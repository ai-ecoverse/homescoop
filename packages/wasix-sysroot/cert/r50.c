#define _GNU_SOURCE
#include <errno.h>
#include <pthread.h>
#include <signal.h>
#include <spawn.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/resource.h>
#include <sys/wait.h>
#include <unistd.h>

extern char **environ;

enum { ABSENT = 900000, MARK = 0x5a5a5a5a };

static volatile sig_atomic_t handled;

static void handler(int sig) {
  (void)sig;
  handled++;
}

static void row(const char *name, long result, int error) {
  if (result == 0 || result == -1 || error) printf("%s: %ld %s\n", name, result, error ? strerror(error) : "-");
  else printf("%s: value %ld -\n", name, result);
}

#define ROW(name, call)        \
  do {                         \
    errno = 0;                 \
    long result_ = (call);     \
    row(name, result_, errno); \
  } while (0)

static pid_t child(const char *script) {
  pid_t pid;
  char *argv[] = {"bash", "-c", (char *)script, NULL};
  posix_spawnattr_t attr;
  posix_spawnattr_init(&attr);
  posix_spawnattr_setflags(&attr, POSIX_SPAWN_SETPGROUP);
  posix_spawnattr_setpgroup(&attr, 0);
  int e = posix_spawnp(&pid, "bash", NULL, &attr, argv, environ);
  if (e) {
    printf("spawn: %s\n", strerror(e));
    exit(9);
  }
  return pid;
}

static const char *who(pid_t got, pid_t want) {
  return got == want ? "the child" : got == 0 ? "0" : got == -1 ? "-1" : "another pid";
}

static const char *usage(const struct rusage *ru) {
  const unsigned char *b = (const unsigned char *)ru;
  size_t zero = 0, kept = 0;
  for (size_t i = 0; i < sizeof *ru; i++) {
    zero += b[i] == 0;
    kept += b[i] == 0xaa;
  }
  return zero == sizeof *ru ? "zero" : kept == sizeof *ru ? "untouched" : "mixed";
}

static void *signal_from_thread(void *arg) {
  (void)arg;
  ROW("kill absent, in a thread", kill(ABSENT, SIGTERM));
  return NULL;
}

static void signals(void) {
  signal(SIGUSR1, handler);
  ROW("kill absent 0", kill(ABSENT, 0));
  ROW("kill absent TERM", kill(ABSENT, SIGTERM));
  ROW("kill group absent 0", kill(-ABSENT, 0));
  ROW("killpg absent 0", killpg(ABSENT, 0));
  ROW("killpg absent TERM", killpg(ABSENT, SIGTERM));
  ROW("kill self 0", kill(getpid(), 0));
  ROW("kill self 65", kill(getpid(), 65));
  ROW("kill self -1", kill(getpid(), -1));
  ROW("kill self 256", kill(getpid(), 256));
  ROW("kill self USR1+256", kill(getpid(), SIGUSR1 + 256));
  printf("handled after the refused signals: %d\n", (int)handled);
  ROW("kill self USR1", kill(getpid(), SIGUSR1));
  printf("handled after kill: %d\n", (int)handled);
  ROW("raise USR1", raise(SIGUSR1));
  printf("handled after raise: %d\n", (int)handled);
  ROW("raise 0", raise(0));
  ROW("raise 65", raise(65));
  ROW("raise 256", raise(256));
  ROW("raise USR1+256", raise(SIGUSR1 + 256));
  printf("handled at the end: %d\n", (int)handled);
  union sigval value = {0};
  stack_t stack = {0};
  ROW("sigqueue self USR1", sigqueue(getpid(), SIGUSR1, value));
  ROW("sigqueue self 256", sigqueue(getpid(), 256, value));
  ROW("sigaltstack query", sigaltstack(NULL, &stack));
  errno = 0;
  pthread_t thread;
  pthread_create(&thread, NULL, signal_from_thread, NULL);
  pthread_join(thread, NULL);
  printf("errno of the main thread: %d\n", errno);
}

static void waits(void) {
  struct rusage ru;
  int status = MARK;
  ROW("waitpid any, no child", waitpid(-1, &status, 0));
  ROW("waitpid any WNOHANG, no child", waitpid(-1, &status, WNOHANG));
  ROW("waitpid absent", waitpid(ABSENT, &status, 0));
  memset(&ru, 0xaa, sizeof ru);
  ROW("wait3, no child", wait3(&status, 0, &ru));
  ROW("wait3 WNOHANG, no child", wait3(&status, WNOHANG, &ru));
  ROW("wait4 any, no child", wait4(-1, &status, 0, &ru));
  ROW("wait4 absent", wait4(ABSENT, &status, 0, &ru));
  printf("usage after the errors: %s\n", usage(&ru));

  pid_t slow = child("sleep 300");
  ROW("kill child 0", kill(slow, 0));
  ROW("killpg child 0", killpg(slow, 0));
  ROW("waitpid child WNOHANG, running", waitpid(slow, &status, WNOHANG));
  ROW("waitpid any WNOHANG, running", waitpid(-1, &status, WNOHANG));
  ROW("wait3 WNOHANG, running", wait3(&status, WNOHANG, &ru));
  ROW("wait4 any WNOHANG, running", wait4(-1, &status, WNOHANG, &ru));
  ROW("wait4 child WNOHANG, running", wait4(slow, &status, WNOHANG, &ru));
  printf("status while running: %s\n", status == MARK ? "untouched" : "changed");
  printf("usage while running: %s\n", usage(&ru));

  pid_t quick[3];
  int seen = 0, codes = 0, idle = 0;
  for (int i = 0; i < 3; i++) {
    char script[16];
    snprintf(script, sizeof script, "exit %d", i + 1);
    quick[i] = child(script);
  }
  for (int turn = 0; turn < 600 && seen < 3; turn++) {
    pid_t got;
    while ((got = waitpid(-1, &status, WNOHANG)) > 0)
      for (int i = 0; i < 3; i++)
        if (got == quick[i]) {
          seen++;
          codes += WIFEXITED(status) && WEXITSTATUS(status) == i + 1;
        }
    if (got == 0) idle = 1;
    if (got == -1) break;
    usleep(50000);
  }
  printf("loop over finished children: seen=%d codes=%d idle=%d\n", seen, codes, idle);
  if (seen < 3)
    for (int i = 0; i < 3; i++) waitpid(quick[i], NULL, 0);

  volatile int *low = (volatile int *)(uintptr_t)0;
  pid_t pid = child("exit 7");
  int before = *low;
  *low = MARK;
  pid_t got = waitpid(pid, NULL, 0);
  int after = *low;
  *low = before;
  printf("waitpid with a NULL status: %s, address 0 %s\n", who(got, pid), after == MARK ? "untouched" : "written");

  memset(&ru, 0xaa, sizeof ru);
  pid = child("exit 8");
  got = wait4(pid, &status, 0, &ru);
  printf("wait4 child: %s exit=%d usage=%s\n", who(got, pid), WEXITSTATUS(status), usage(&ru));
  memset(&ru, 0xaa, sizeof ru);
  pid = child("exit 9");
  got = wait3(&status, 0, &ru);
  printf("wait3: %s exit=%d usage=%s\n", who(got, pid), WEXITSTATUS(status), usage(&ru));
  pid = child("exit 10");
  got = wait4(-1, &status, 0, NULL);
  printf("wait4 any without usage: %s exit=%d\n", who(got, pid), WEXITSTATUS(status));
  pid = child("exit 11");
  got = wait(&status);
  printf("wait: %s exit=%d\n", who(got, pid), WEXITSTATUS(status));
  printf("system: %d\n", WEXITSTATUS(system("exit 12")));

  ROW("kill child STOP", kill(slow, SIGSTOP));
  got = waitpid(slow, &status, WUNTRACED);
  printf("waitpid WUNTRACED: %s stopped=%d\n", who(got, slow), WIFSTOPPED(status) && WSTOPSIG(status) == SIGSTOP);
  ROW("kill child CONT", kill(slow, SIGCONT));
  ROW("killpg child KILL", killpg(slow, SIGKILL));
  got = waitpid(-1, &status, 0);
  printf("waitpid any: %s killed=%d\n", who(got, slow), WIFSIGNALED(status) && WTERMSIG(status) == SIGKILL);
  ROW("kill child 0, waited for", kill(slow, 0));
  ROW("waitpid child, waited for", waitpid(slow, &status, 0));
}

int main(int argc, char **argv) {
  setvbuf(stdout, NULL, _IOLBF, 0);
  if (argc > 1 && !strcmp(argv[1], "hold")) {
    printf("%d\n", (int)getpid());
    sleep(600);
    return 0;
  }
  if (argc > 2 && !strcmp(argv[1], "other")) {
    pid_t pid = atoi(argv[2]);
    ROW("kill other 0", kill(pid, 0));
    ROW("kill other TERM", kill(pid, SIGTERM));
    ROW("kill other KILL", kill(pid, SIGKILL));
    return 0;
  }
  if (argc > 1 && !strcmp(argv[1], "waits")) waits();
  else signals();
  puts("r50 done");
  return 0;
}
