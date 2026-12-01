#define _GNU_SOURCE
#include <errno.h>
#include <signal.h>
#include <spawn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>

static int groups(int *pgid, int *sid) {
  FILE *f = fopen("/proc/self/stat", "r");
  if (!f) return -1;
  int ok = fscanf(f, "%*d %*s %*c %*d %d %d", pgid, sid) == 2;
  fclose(f);
  return ok ? 0 : -1;
}

static int child(const char *row, int parent_group, int first) {
  int pgid, sid;
  sigset_t mask;
  if (groups(&pgid, &sid) || sigprocmask(SIG_BLOCK, NULL, &mask)) return 1;
  if (!getenv("R45_CHILD") || strcmp(getenv("R45_CHILD"), "yes")) return 2;
  if (!strcmp(row, "setsid")) printf("setsid child: sid=pid %d\n", sid == getpid());
  if (!strcmp(row, "newgroup")) printf("newgroup child: pgid=pid %d\n", pgid == getpid());
  if (!strcmp(row, "group")) printf("group child: pgid=parent-group %d\n", pgid == parent_group);
  if (!strcmp(row, "mask")) {
    printf("mask child:");
    for (int sig = 1; sig <= 64; sig++) if (sigismember(&mask, sig)) printf(" %d", sig);
    puts("");
  }
  if (!strcmp(row, "ids")) printf("ids child: matched %d\n", getuid() == first && geteuid() == first && getgid() == first && getegid() == first);
  return 7;
}

static const char *error_name(int e) {
  if (e == ENOTSUP) return "ENOTSUP";
  if (e == EINVAL) return "EINVAL";
  if (e == ENOSYS) return "ENOSYS";
  return strerror(e);
}

static int row(const char *name, short flags, int parent_group, int first) {
  posix_spawnattr_t attr;
  sigset_t mask;
  char group_arg[20], first_arg[20];
  snprintf(group_arg, sizeof group_arg, "%d", parent_group);
  snprintf(first_arg, sizeof first_arg, "%d", first);
  char *args[] = {"r45", "child", (char *)name, group_arg, first_arg, NULL};
  char *env[] = {"R45_CHILD=yes", NULL};
  if (posix_spawnattr_init(&attr) || sigemptyset(&mask) || sigaddset(&mask, 1) ||
      sigaddset(&mask, 31) || sigaddset(&mask, 40) || sigaddset(&mask, 64) ||
      posix_spawnattr_setsigmask(&attr, &mask) ||
      posix_spawnattr_setpgroup(&attr, !strcmp(name, "group") ? parent_group : 0)) return 1;
  if (!strcmp(name, "unknown")) {
    if (posix_spawnattr_setflags(&attr, flags) != EINVAL) return 2;
    attr.__flags = flags;
  } else if (posix_spawnattr_setflags(&attr, flags)) return 3;
  pid_t pid = -42;
  int status = 0;
  int e = posix_spawnp(&pid, "r45", NULL, !strcmp(name, "null") ? NULL : &attr, args, env);
  posix_spawnattr_destroy(&attr);
  if (e) {
    int empty = waitpid(-1, &status, 0) == -1 && errno == ECHILD;
    printf("%s: %s no-child=%d\n", name, error_name(e), empty && pid == -42);
  } else {
    int ok = pid > 0 && waitpid(pid, &status, 0) == pid && WIFEXITED(status);
    printf("%s: child exit %d\n", name, ok ? WEXITSTATUS(status) : -1);
  }
  return 0;
}

int main(int argc, char **argv) {
  setvbuf(stdout, NULL, _IONBF, 0);
  if (argc == 5 && !strcmp(argv[1], "child")) return child(argv[2], atoi(argv[3]), atoi(argv[4]));
  int pgid, sid;
  if (groups(&pgid, &sid)) return 1;
  if (argc == 4 && !strcmp(argv[1], "ids")) {
    int a = atoi(argv[2]), b = atoi(argv[3]);
    if (a <= 0 || b <= 0 || a == b || setresgid(a, b, b) || setresuid(a, b, b)) return 2;
    if (row("ids", POSIX_SPAWN_RESETIDS, pgid, a)) return 3;
    printf("ids parent: unchanged %d\n", getuid() == a && geteuid() == b && getgid() == a && getegid() == b);
    return 0;
  }
  if (row("setsid", POSIX_SPAWN_SETSID, pgid, 0) || row("newgroup", POSIX_SPAWN_SETPGROUP, pgid, 0) ||
      row("group", POSIX_SPAWN_SETPGROUP, pgid, 0) || row("mask", POSIX_SPAWN_SETSIGMASK | POSIX_SPAWN_USEVFORK, pgid, 0) ||
      row("schedparam", POSIX_SPAWN_SETSCHEDPARAM, pgid, 0) || row("scheduler", POSIX_SPAWN_SETSCHEDULER, pgid, 0) ||
      row("unknown", 0x100, pgid, 0) || row("zero", 0, pgid, 0) || row("hint", POSIX_SPAWN_USEVFORK, pgid, 0)) return 4;
  if (argc == 2 && !strcmp(argv[1], "baseline")) return 0;
  if (row("null", 0, pgid, 0) || row("sigdef", POSIX_SPAWN_SETSIGDEF, pgid, 0)) return 5;
  int status = system("exit 7");
  if (status < 0) printf("system: %s\n", error_name(errno));
  else printf("system: exit %d\n", WIFEXITED(status) ? WEXITSTATUS(status) : -1);
  return 0;
}
