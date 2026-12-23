#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <pthread.h>
#include <spawn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>

extern char **environ;
int execvpe(const char *, char *const[], char *const[]);

static const char self[] = "/usr/bin/r49";
static char *given[] = {"R49_GIVEN=by the call", "R49_CHANGE=given", NULL};

enum { OWN, ENV };

static const struct function {
  const char *name;
  int takes;
} functions[] = {
    {"execv", OWN},   {"execl", OWN},   {"execvp", OWN},  {"execlp", OWN},      {"execve", ENV},       {"execle", ENV},
    {"execvpe", ENV}, {"fexecve", ENV}, {"popen", OWN},   {"system", OWN},      {"posix_spawn", ENV},  {"posix_spawnp", ENV},
};

#define FUNCTIONS (sizeof functions / sizeof *functions)

static const char *own_states[] = {"start", "changed", "cleared", "null", "empty", "assigned", "many"};
static const char *env_states[] = {"environ", "given", "none", "NULL"};

static int compare(const void *a, const void *b) {
  return strcmp(*(char *const *)a, *(char *const *)b);
}

static void entry(const char *s) {
  fputs(" [", stdout);
  for (; *s; s++) {
    if (*s == '\n') fputs("\\n", stdout);
    else putchar(*s);
  }
  putchar(']');
}

static int show(const char *label) {
  size_t n = 0;
  size_t many = 0;
  while (environ && environ[n]) n++;
  char **sorted = calloc(n + 1, sizeof *sorted);
  if (!sorted) return 9;
  for (size_t i = 0; i < n; i++) sorted[i] = environ[i];
  qsort(sorted, n, sizeof *sorted, compare);
  printf("%s:", label);
  for (size_t i = 0; i < n; i++) {
    if (!strncmp(sorted[i], "R49_MANY_", 9)) many++;
    else entry(sorted[i]);
  }
  if (many) printf(" many=%zu", many);
  printf("\n");
  return fflush(stdout) ? 9 : 0;
}

static int change(const char *state) {
  static char *assigned[] = {"R49_CHANGE=assigned", "R49_NEW=assigned", NULL};
  static char *empty[] = {NULL};
  char name[32];
  if (!strcmp(state, "start")) return 0;
  if (!strcmp(state, "cleared")) return clearenv();
  if (!strcmp(state, "null")) {
    environ = NULL;
    return 0;
  }
  if (!strcmp(state, "assigned")) {
    environ = assigned;
    return 0;
  }
  if (!strcmp(state, "empty")) {
    environ = empty;
    return 0;
  }
  if (!strcmp(state, "many"))
    for (int i = 0; i < 3000; i++) {
      snprintf(name, sizeof name, "R49_MANY_%d", i);
      if (setenv(name, "x", 1)) return -1;
    }
  if (setenv("R49_NEW", "new = with\nnewline", 1) || setenv("R49_CHANGE", "changed", 1)) return -1;
  if (setenv("R49_TWICE", "first", 1) || setenv("R49_TWICE", "", 1)) return -1;
  return unsetenv("R49_GONE");
}

static int reap(pid_t pid) {
  int status;
  if (waitpid(pid, &status, 0) != pid) return 8;
  return WIFEXITED(status) ? WEXITSTATUS(status) : 7;
}

static int call(const char *name, const char *label, char *const *env) {
  char *argv[] = {"r49", "show", (char *)label, NULL};
  char command[256];
  pid_t pid;
  snprintf(command, sizeof command, "exec %s show '%s'", self, label);
  if (!strcmp(name, "execv")) execv(self, argv);
  else if (!strcmp(name, "execl")) execl(self, "r49", "show", label, (char *)NULL);
  else if (!strcmp(name, "execvp")) execvp(self, argv);
  else if (!strcmp(name, "execlp")) execlp(self, "r49", "show", label, (char *)NULL);
  else if (!strcmp(name, "execve")) execve(self, argv, env);
  else if (!strcmp(name, "execle")) execle(self, "r49", "show", label, (char *)NULL, env);
  else if (!strcmp(name, "execvpe")) execvpe(self, argv, env);
  else if (!strcmp(name, "fexecve")) {
    int fd = open(self, O_RDONLY | O_CLOEXEC);
    if (fd < 0) return 6;
    fexecve(fd, argv, env);
  } else if (!strcmp(name, "posix_spawn")) {
    int e = posix_spawn(&pid, self, NULL, NULL, argv, env);
    if (!e) return reap(pid);
    errno = e;
  } else if (!strcmp(name, "posix_spawnp")) {
    int e = posix_spawnp(&pid, self, NULL, NULL, argv, env);
    if (!e) return reap(pid);
    errno = e;
  } else if (!strcmp(name, "popen")) {
    FILE *f = popen(command, "r");
    int c;
    if (f) {
      while ((c = getc(f)) != EOF) putchar(c);
      fflush(stdout);
      return pclose(f);
    }
  } else if (!strcmp(name, "system")) {
    return system(command) ? 5 : 0;
  }
  printf("%s: %s\n", label, strerror(errno));
  fflush(stdout);
  return 4;
}

static int invoke(const char *way, const char *name, const char *state) {
  char label[96];
  char *const none[] = {NULL};
  char *const *env = environ;
  snprintf(label, sizeof label, "%s %s %s", way, name, state);
  if (!strcmp(state, "environ")) {
    if (change("changed")) return 3;
    env = environ;
  } else if (!strcmp(state, "given")) env = given;
  else if (!strcmp(state, "none")) env = none;
  else if (!strcmp(state, "NULL")) env = NULL;
  else if (change(state)) return 3;
  return call(name, label, env);
}

static int parent(const char *name, const char *state) {
  if (change(state)) return 3;
  char label[96];
  snprintf(label, sizeof label, "parent %s %s", name, state);
  pid_t pid = fork();
  if (pid < 0) return 2;
  if (!pid) _exit(call(name, label, environ));
  return reap(pid);
}

static int shell(void) {
  if (change("changed")) return 3;
  pid_t pid = fork();
  if (pid < 0) return 2;
  if (!pid) {
    execl("/bin/sh", "sh", "-c", "echo \"shell: [$R49_CHANGE] [$R49_KEEP] [${R49_GONE-unset}] [$R49_NEW]\"; true", (char *)NULL);
    _exit(4);
  }
  return reap(pid);
}

static int refused(void) {
  static const char *paths[] = {"/tmp/r49-missing", "/tmp"};
  for (size_t i = 0; i < 2; i++) {
    char *argv[] = {"r49", NULL};
    errno = 0;
    int r = execv(paths[i], argv);
    printf("execv %s: %d %s\n", paths[i], r, strerror(errno));
    errno = 0;
    r = execl(paths[i], "r49", (char *)NULL);
    printf("execl %s: %d %s\n", paths[i], r, strerror(errno));
  }
  return 0;
}

struct job {
  const char *way;
  const char *name;
  const char *state;
  int result;
};

static void *work(void *p) {
  struct job *job = p;
  if (!strcmp(job->way, "thread")) {
    job->result = invoke("thread", job->name, job->state);
    return NULL;
  }
  pid_t pid = fork();
  if (!pid) _exit(invoke(job->way, job->name, job->state));
  job->result = pid < 0 ? 2 : reap(pid);
  return NULL;
}

int main(int argc, char **argv) {
  if (argc == 3 && !strcmp(argv[1], "show")) return show(argv[2]);
  if (argc == 4 && !strcmp(argv[1], "direct")) return invoke("direct", argv[2], argv[3]);
  if (argc == 4 && !strncmp(argv[1], "thread", 6)) {
    struct job job = {argv[1], argv[2], argv[3], 0};
    pthread_t t;
    if (pthread_create(&t, NULL, work, &job) || pthread_join(t, NULL)) return 2;
    return job.result;
  }
  if (argc == 4 && !strcmp(argv[1], "parent")) return parent(argv[2], argv[3]);
  if (argc == 2 && !strcmp(argv[1], "shell")) return shell();
  if (argc == 2 && !strcmp(argv[1], "refused")) return refused();
  if (argc == 2 && !strcmp(argv[1], "fork")) {
    for (size_t i = 0; i < FUNCTIONS; i++) {
      const char **states = functions[i].takes == ENV ? env_states : own_states;
      size_t n = functions[i].takes == ENV ? sizeof env_states / sizeof *env_states : sizeof own_states / sizeof *own_states;
      for (size_t j = 0; j < n; j++) {
        fflush(stdout);
        pid_t pid = fork();
        if (pid < 0) {
          printf("fork: %s\n", strerror(errno));
          return 2;
        }
        if (!pid) _exit(invoke("fork", functions[i].name, states[j]));
        int status = reap(pid);
        if (status) printf("fork %s %s: exit %d\n", functions[i].name, states[j], status);
      }
    }
    return 0;
  }
  return 1;
}
