#define _GNU_SOURCE
#include <errno.h>
#include <semaphore.h>
#include <signal.h>
#include <stdio.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>

static volatile sig_atomic_t handled;
static void on_signal(int s) { (void)s; handled++; }

static const char *result(int r) {
  static char b[64];
  if (r == -1) snprintf(b, sizeof b, "-1 %s", strerror(errno));
  else snprintf(b, sizeof b, "%d", r);
  return b;
}

static void set(const char *name, int sig) {
  struct sigaction sa, old;
  memset(&sa, 0, sizeof sa);
  sa.sa_handler = on_signal;
  errno = 0;
  printf("sigaction %s, a handler: %s\n", name, result(sigaction(sig, &sa, NULL)));
  sa.sa_handler = SIG_IGN;
  errno = 0;
  printf("sigaction %s, ignored: %s\n", name, result(sigaction(sig, &sa, &old)));
  sa.sa_handler = SIG_DFL;
  errno = 0;
  printf("sigaction %s, default: %s\n", name, result(sigaction(sig, &sa, NULL)));
  memset(&old, 0xff, sizeof old);
  errno = 0;
  int r = sigaction(sig, NULL, &old);
  printf("sigaction %s, asked: %s%s\n", name, result(r), r ? "" : old.sa_handler == SIG_DFL ? " default" : " other");
  errno = 0;
  void (*f)(int) = signal(sig, on_signal);
  printf("signal %s: %s\n", name, f == SIG_ERR ? strerror(errno) : f == SIG_DFL ? "default before" : "other before");
  signal(sig, SIG_DFL);
}

static void ends(const char *name, int sig) {
  pid_t pid = fork();
  if (pid < 0) { printf("fork: %s\n", strerror(errno)); return; }
  if (pid == 0) {
    signal(sig, on_signal);
    if (sig == SIGSTOP) alarm(1);
    kill(getpid(), sig);
    _exit(3);
  }
  int st = 0;
  waitpid(pid, &st, WUNTRACED);
  if (WIFSTOPPED(st)) {
    printf("%s: stopped by %d\n", name, WSTOPSIG(st));
    kill(pid, SIGKILL);
    waitpid(pid, &st, 0);
  } else if (WIFSIGNALED(st)) printf("%s: ended by %d\n", name, WTERMSIG(st));
  else printf("%s: exit %d\n", name, WEXITSTATUS(st));
}

int main(void) {
  setvbuf(stdout, NULL, _IONBF, 0);
  set("KILL", SIGKILL);
  set("STOP", SIGSTOP);
  set("USR1", SIGUSR1);
  set("0", 0);
  set("65", 65);
  ends("KILL with a handler asked for", SIGKILL);
  ends("STOP with a handler asked for", SIGSTOP);
#if defined(_POSIX_SEMAPHORES) && _POSIX_SEMAPHORES > 0
  printf("_POSIX_SEMAPHORES: as sysconf says %d\n", sysconf(_SC_SEMAPHORES) == _POSIX_SEMAPHORES);
#else
  printf("_POSIX_SEMAPHORES: none\n");
#endif
  sem_t s;
  int made = sem_init(&s, 0, 1), waited = sem_wait(&s), tried = sem_trywait(&s);
  printf("a semaphore: %d %d %s\n", made, waited, result(tried));
  printf("r55 done\n");
  return 0;
}
