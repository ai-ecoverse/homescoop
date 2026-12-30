#include <errno.h>
#include <pthread.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>

static pthread_t first;
static volatile sig_atomic_t in_first, in_other, code, sender;
static volatile int stop, told;

static void handler(int sig, siginfo_t *si, void *context) {
  (void)sig;
  (void)context;
  if (pthread_equal(pthread_self(), first)) in_first++;
  else in_other++;
  code = si->si_code;
  sender = si->si_pid;
}

static void install(int sig) {
  struct sigaction sa = {.sa_sigaction = handler, .sa_flags = SA_SIGINFO | SA_RESTART};
  sigaction(sig, &sa, NULL);
}

static void reset(void) { in_first = in_other = code = sender = 0; }

static const char *said(void) {
  static char text[64];
  const char *c = code == SI_TKILL ? "SI_TKILL" : code == SI_USER ? "SI_USER" : "none";
  snprintf(text, sizeof text, "%d in the first thread, %d in another, %s%s", (int)in_first, (int)in_other, c, !code && !sender ? "" : sender == getpid() ? " from us" : " from nobody");
  return text;
}

static void mask(int how, int sig) {
  sigset_t set;
  sigemptyset(&set);
  sigaddset(&set, sig);
  pthread_sigmask(how, &set, NULL);
}

static int pending(int sig) {
  sigset_t set;
  sigpending(&set);
  return sigismember(&set, sig);
}

static void settle(void) {
  for (int i = 0; i < 100; i++) usleep(1000);
}

static void *sleeper(void *arg) {
  while (!stop) {
    usleep(1000);
    if (told) *(int *)arg = pending(SIGUSR1), told = 0;
  }
  return NULL;
}

static void *kills_first(void *arg) { return (void *)(long)pthread_kill(first, *(int *)arg); }

static void *raises(void *arg) {
  int before = 0, right = 0;
  (void)arg;
  for (int i = 0; i < 200; i++) {
    before = in_other;
    if (!raise(SIGUSR1) && in_other == before + 1) right++;
  }
  printf("raise in a second thread: %d of 200 before it returns\n", right);
  return NULL;
}

static void *raises_blocked(void *arg) {
  (void)arg;
  mask(SIG_BLOCK, SIGUSR1);
  raise(SIGUSR1);
  settle();
  int was = pending(SIGUSR1);
  printf("raise in a second thread that blocks it: pending %d, meanwhile %s\n", was, said());
  mask(SIG_UNBLOCK, SIGUSR1);
  printf("after unblocking: %s\n", said());
  return NULL;
}

static void *errors(void *arg) {
  errno = 0;
  int zero = raise(0), bad = raise(65);
  printf("%s: raise(0) %d, raise(65) %d %s, pthread_kill(first, 0) %d, pthread_kill(first, 65) %s\n", (char *)arg, zero, bad, strerror(errno), pthread_kill(first, 0), strerror(pthread_kill(first, 65)));
  return NULL;
}

static void run(void *(*work)(void *), void *arg) {
  pthread_t t;
  if (pthread_create(&t, NULL, work, arg)) exit(3);
  pthread_join(t, NULL);
}

static void basic(void) {
  int usr1 = SIGUSR1;
  errors("first thread");
  run(errors, "second thread");
  int r = pthread_kill(first, SIGUSR1);
  printf("pthread_kill to the first thread by itself: %d, %s\n", r, said());
  reset();
  run(kills_first, &usr1);
  settle();
  printf("pthread_kill to the first thread by another: %s\n", said());
  reset();
  mask(SIG_BLOCK, SIGUSR1);
  pthread_kill(first, SIGUSR1);
  settle();
  printf("pthread_kill, blocked, no other thread: pending %d, meanwhile %s\n", pending(SIGUSR1), said());
  mask(SIG_UNBLOCK, SIGUSR1);
  printf("after unblocking: %s\n", said());
  reset();
  int before = 0, right = 0;
  for (int i = 0; i < 200; i++) {
    before = in_first;
    if (!raise(SIGUSR1) && in_first == before + 1) right++;
  }
  printf("raise in the first thread: %d of 200 before it returns, %s\n", right, said());
  reset();
  fflush(stdout);
  pid_t pid = fork();
  if (!pid) {
    int a = raise(SIGUSR1), n = in_first, b = pthread_kill(pthread_self(), SIGUSR1), m = in_first - n;
    printf("forked child: raise %d %d, pthread_kill %d %d, %s\n", a, n, b, m, said());
    fflush(stdout);
    _exit(0);
  }
  if (pid < 0) printf("fork: %s\n", strerror(errno));
  else waitpid(pid, &r, 0);
}

static void second(void) {
  run(raises, NULL);
  printf("in all: %s\n", said());
  reset();
  run(raises_blocked, NULL);
}

static void held(void) {
  int theirs = -1, usr1 = SIGUSR1;
  pthread_t t;
  if (pthread_create(&t, NULL, sleeper, &theirs)) exit(3);
  for (int by = 0; by < 2; by++) {
    reset();
    mask(SIG_BLOCK, SIGUSR1);
    if (by) run(kills_first, &usr1);
    else pthread_kill(first, SIGUSR1);
    settle();
    told = 1;
    while (told) usleep(1000);
    printf("blocked, sent by %s: pending %d, in the other thread %d, meanwhile %s\n", by ? "another" : "itself", pending(SIGUSR1), theirs, said());
    mask(SIG_UNBLOCK, SIGUSR1);
    settle();
    printf("after unblocking: %s\n", said());
  }
  mask(SIG_BLOCK, SIGTERM);
  pthread_kill(first, SIGTERM);
  settle();
  printf("SIGTERM without a handler, blocked: alive, pending %d\n", pending(SIGTERM));
  stop = 1;
  pthread_join(t, NULL);
}

static void *draws(void *arg) {
  unsigned char ours[32], theirs[32];
  int p[2];
  arc4random_buf(ours, 8);
  if (pipe(p)) exit(4);
  fflush(stdout);
  pid_t pid = fork();
  if (pid < 0) {
    printf("random bytes after fork in the %s thread: %s\n", (char *)arg, strerror(errno));
    return NULL;
  }
  arc4random_buf(ours, sizeof ours);
  if (!pid) _exit(write(p[1], ours, sizeof ours) != sizeof ours);
  int status = -1;
  waitpid(pid, &status, 0);
  ssize_t n = read(p[0], theirs, sizeof theirs);
  printf("random bytes after fork in the %s thread: %s\n", (char *)arg, status || n != sizeof theirs ? "lost" : memcmp(ours, theirs, sizeof ours) ? "the child has its own" : "the same in the child");
  return NULL;
}

static void *die(void *arg) {
  char **argv = arg;
  int sig = atoi(argv[3]);
  if (!strcmp(argv[2], "abort")) abort();
  if (!strcmp(argv[2], "raise")) raise(sig);
  else pthread_kill(first, sig);
  for (int i = 0; i < 20; i++) usleep(1000);
  puts("went on");
  return NULL;
}

int main(int argc, char **argv) {
  setvbuf(stdout, NULL, _IOLBF, 0);
  first = pthread_self();
  if (argc > 4 && !strcmp(argv[1], "die")) {
    puts("start");
    if (!strcmp(argv[4], "first")) die(argv);
    else run(die, argv);
    return 0;
  }
  install(SIGUSR1);
  if (argc > 1 && !strcmp(argv[1], "basic")) basic();
  if (argc > 1 && !strcmp(argv[1], "second")) second();
  if (argc > 1 && !strcmp(argv[1], "held")) held();
  if (argc > 1 && !strcmp(argv[1], "random")) {
    draws("first");
    run(draws, "second");
  }
  puts("r52 done");
  return 0;
}
