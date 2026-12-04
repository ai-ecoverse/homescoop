/*
 * posix_spawn file actions and the environment, through slicc_spawn.c and
 * slicc-env.js (homescoop#1302, #612):
 *   spawn-test fa r|w PATH   spawn itself with fd 0 (r) or 1 (w) opened on PATH;
 *                            prints "fa <errno name>" (0 when it ran)
 *   spawn-test env-i         spawn itself with an empty environment ("env")
 *   spawn-test env           print the environment, one entry per line
 *   spawn-test child         print "child ran"
 */
#include <emscripten.h>
#include <errno.h>
#include <fcntl.h>
#include <spawn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>

extern char **environ;

EM_JS_DEPS(spawn_test, "$stringToUTF8,$lengthBytesUTF8");

EM_JS(int, spawn_test_watch, (void), {
  const kernel = Module.sliccKernel;
  if (!kernel) return 0;
  const spawn = kernel.spawn;
  kernel.spawn = function (...args) {
    Module.spawnTestSeen = JSON.stringify(args.slice(4));
    return spawn.apply(this, args);
  };
  return 1;
});

EM_JS(int, spawn_test_seen, (char *buf, int len), {
  const seen = Module.spawnTestSeen || 'none';
  stringToUTF8(seen, buf, len);
  return lengthBytesUTF8(seen);
});

static const char *name(int e) {
  switch (e) {
    case 0: return "0";
    case ENOENT: return "ENOENT";
    case EACCES: return "EACCES";
    case ENOTDIR: return "ENOTDIR";
    case EISDIR: return "EISDIR";
    default: return strerror(e);
  }
}

static int run(char *const argv[], char *const envp[], posix_spawn_file_actions_t *fa) {
  pid_t pid;
  int r = posix_spawnp(&pid, "spawn-test", fa, NULL, argv, envp);
  if (r == 0) {
    int st;
    if (waitpid(pid, &st, 0) != pid || !WIFEXITED(st) || WEXITSTATUS(st) != 0) return -1;
  }
  return r;
}

int main(int argc, char **argv) {
  if (argc >= 2 && strcmp(argv[1], "child") == 0) {
    printf("child ran\n");
    return 0;
  }
  if (argc == 4 && strcmp(argv[1], "probe") == 0) {
    int n = atoi(argv[2]);
    int flags = fcntl(n, F_GETFD);
    FILE *f = fopen(argv[3], "w");
    if (!f) return 1;
    fprintf(f, "fd %d %s\n", n, flags < 0 ? "closed" : "open");
    return fclose(f) != 0;
  }
  if (argc == 6 && strcmp(argv[1], "cloexec") == 0) {
    int n = atoi(argv[2]);
    if (n > 2) {
      int fd = open(argv[4], O_RDONLY);
      if (fd < 0 || (fd != n && (dup2(fd, n) != n || close(fd) != 0))) {
        fprintf(stderr, "spawn-test: cloexec: open %s: %s\n", argv[4], strerror(errno));
        return 1;
      }
    }
    if (fcntl(n, F_SETFD, FD_CLOEXEC) != 0) {
      fprintf(stderr, "spawn-test: cloexec: F_SETFD %d: %s\n", n, strerror(errno));
      return 1;
    }
    posix_spawn_file_actions_t fa;
    posix_spawn_file_actions_init(&fa);
    char list[256];
    snprintf(list, sizeof list, "%s", argv[3]);
    for (char *step = strtok(list, ","); step; step = strtok(NULL, ",")) {
      if (strncmp(step, "dup2:", 5) == 0) posix_spawn_file_actions_adddup2(&fa, atoi(step + 5), n);
      else if (strcmp(step, "close") == 0) posix_spawn_file_actions_addclose(&fa, n);
      else if (strcmp(step, "open") == 0) posix_spawn_file_actions_addopen(&fa, n, argv[4], O_RDONLY, 0);
      else if (strcmp(step, "none") != 0) return 64;
    }
    int watched = spawn_test_watch();
    char *cargv[] = {"spawn-test", "probe", argv[2], argv[5], NULL};
    fflush(stdout);
    int r = run(cargv, environ, &fa);
    posix_spawn_file_actions_destroy(&fa);
    int flags = fcntl(n, F_GETFD);
    char seen[1024];
    spawn_test_seen(seen, sizeof seen);
    printf("spawn %s\nwatched %d\nparent fd %d %s\nkernel %s\n", r < 0 ? "child failed" : name(r), watched, n,
           flags < 0 ? "closed" : (flags & FD_CLOEXEC) ? "cloexec" : "inherit", seen);
    return 0;
  }
  if (argc >= 2 && strcmp(argv[1], "env") == 0) {
    for (char **e = environ; *e; e++) printf("%s\n", *e);
    return 0;
  }
  if (argc >= 2 && strcmp(argv[1], "env-i") == 0) {
    char *cargv[] = {"spawn-test", "env", NULL};
    char *cenv[] = {NULL};
    fflush(stdout);
    int r = run(cargv, cenv, NULL);
    if (r != 0) fprintf(stderr, "spawn-test: env-i: %d\n", r);
    return r != 0;
  }
  if (argc == 4 && strcmp(argv[1], "fa") == 0) {
    int write = strcmp(argv[2], "w") == 0;
    posix_spawn_file_actions_t fa;
    posix_spawn_file_actions_init(&fa);
    posix_spawn_file_actions_addopen(&fa, write ? 1 : 0, argv[3], write ? O_WRONLY | O_CREAT | O_TRUNC : O_RDONLY, 0644);
    char *cargv[] = {"spawn-test", "child", NULL};
    fflush(stdout);
    int r = run(cargv, environ, &fa);
    posix_spawn_file_actions_destroy(&fa);
    printf("fa %s\n", r < 0 ? "child failed" : name(r));
    return 0;
  }
  fprintf(stderr, "usage: spawn-test fa r|w PATH | env-i | env | child | cloexec N none|ACTION[,ACTION...] FILE OUT | probe N OUT\n");
  return 64;
}
