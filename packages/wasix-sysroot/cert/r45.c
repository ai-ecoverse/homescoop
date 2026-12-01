#define _GNU_SOURCE
#include <errno.h>
#include <limits.h>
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

static int child(const char *row, int parent_group) {
  int pgid, sid;
  sigset_t mask;
  if (groups(&pgid, &sid) || sigprocmask(SIG_BLOCK, NULL, &mask)) return 1;
  if (!getenv("R45_CHILD") || strcmp(getenv("R45_CHILD"), "yes")) return 2;
  if (!strcmp(row, "setsid")) printf("setsid child: sid=pid %d\n", sid == getpid());
  if (!strcmp(row, "newgroup")) printf("newgroup child: pgid=pid %d\n", pgid == getpid());
  if (!strcmp(row, "group")) printf("group child: pgid=parent-group %d\n", pgid == parent_group);
  if (!strcmp(row, "sigdef") || !strcmp(row, "inherit-disposition")) {
    struct sigaction sa;
    if (sigaction(SIGUSR1, NULL, &sa)) return 3;
    printf("%s child: %s\n", row, sa.sa_handler == SIG_DFL ? "default" : sa.sa_handler == SIG_IGN ? "ignored" : "handler");
  }
  if (!strcmp(row, "mask") || !strcmp(row, "inherit-mask") || !strcmp(row, "empty-mask")) {
    printf("%s child:", row);
    for (int sig = 1; sig <= 64; sig++) if (sigismember(&mask, sig)) printf(" %d", sig);
    puts("");
  }
  if (!strcmp(row, "ids") || !strcmp(row, "inherit-ids"))
    printf("%s child: %d:%d/%d:%d\n", row, getuid(), geteuid(), getgid(), getegid());
  return 7;
}

static const char *error_name(int e) {
  if (e == ENOTSUP) return "ENOTSUP";
  if (e == EINVAL) return "EINVAL";
  if (e == EPERM) return "EPERM";
  if (e == ENOSYS) return "ENOSYS";
  return strerror(e);
}

static int row(const char *name, short flags, int parent_group) {
  posix_spawnattr_t attr;
  sigset_t mask;
  char group_arg[20];
  snprintf(group_arg, sizeof group_arg, "%d", parent_group);
  char *args[] = {"r45", "child", (char *)name, group_arg, NULL};
  char *env[] = {"R45_CHILD=yes", NULL};
  if (posix_spawnattr_init(&attr) || sigemptyset(&mask)) return 1;
  if (!strcmp(name, "mask") && (sigaddset(&mask, 1) || sigaddset(&mask, SIGKILL) ||
      sigaddset(&mask, 31) || sigaddset(&mask, 40) || sigaddset(&mask, 64))) return 1;
  if (posix_spawnattr_setsigmask(&attr, &mask)) return 1;
  if ((flags & POSIX_SPAWN_SETSIGDEF) && (sigemptyset(&mask) || sigaddset(&mask, SIGUSR1) ||
      posix_spawnattr_setsigdefault(&attr, &mask))) return 1;
  int group = !strcmp(name, "missing-group") ? INT_MAX : !strcmp(name, "group") ? parent_group : 0;
  if (posix_spawnattr_setpgroup(&attr, group)) return 1;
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
  if (argc == 4 && !strcmp(argv[1], "child")) return child(argv[2], atoi(argv[3]));
  int pgid, sid;
  if (groups(&pgid, &sid)) return 1;
  if (argc == 4 && !strcmp(argv[1], "ids")) {
    int a = atoi(argv[2]), b = atoi(argv[3]);
    if (a <= 0 || b <= 0 || a == b || setresgid(a, b, b) || setresuid(a, b, b)) return 2;
    if (row("inherit-ids", POSIX_SPAWN_SETSID, pgid) || row("ids", POSIX_SPAWN_RESETIDS, pgid)) return 3;
    printf("ids parent: unchanged %d\n", getuid() == a && geteuid() == b && getgid() == a && getegid() == b);
    return 0;
  }
  if (row("setsid", POSIX_SPAWN_SETSID, pgid) || row("newgroup", POSIX_SPAWN_SETPGROUP, pgid) ||
      row("group", POSIX_SPAWN_SETPGROUP, pgid) || row("mask", POSIX_SPAWN_SETSIGMASK | POSIX_SPAWN_USEVFORK, pgid) ||
      row("schedparam", POSIX_SPAWN_SETSCHEDPARAM, pgid) || row("scheduler", POSIX_SPAWN_SETSCHEDULER, pgid) ||
      row("unknown", 0x100, pgid) || row("zero", 0, pgid) || row("hint", POSIX_SPAWN_USEVFORK, pgid)) return 4;
  if (argc == 2 && !strcmp(argv[1], "baseline")) return 0;
  if (row("null", 0, pgid)) return 5;
  if (signal(SIGUSR1, SIG_IGN) == SIG_ERR || row("sigdef", POSIX_SPAWN_SETSIGDEF, pgid)) return 5;
  if (argc != 2 || strcmp(argv[1], "stub")) {
    sigset_t set;
    if (row("inherit-disposition", 0, pgid) || row("missing-group", POSIX_SPAWN_SETPGROUP, pgid) ||
        sigemptyset(&set) || sigaddset(&set, SIGUSR2) || sigprocmask(SIG_SETMASK, &set, NULL) ||
        row("inherit-mask", 0, pgid) || row("empty-mask", POSIX_SPAWN_SETSIGMASK, pgid)) return 5;
  }
  int status = system("exit 7");
  if (status < 0) printf("system: %s\n", error_name(errno));
  else printf("system: exit %d\n", WIFEXITED(status) ? WEXITSTATUS(status) : -1);
  return 0;
}
