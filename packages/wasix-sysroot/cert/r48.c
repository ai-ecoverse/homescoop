#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/select.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

enum { PSELECT, PPOLL };
enum { FOREVER, ZERO, LONG };
enum { BEFORE, DURING, AFTER };
enum { EMPTY, READY, NONE };
enum { OPEN, SHUT };

static const char *const FUNCTION[] = { "pselect", "ppoll" };
static const char *const TIMEOUT[] = { "forever", "zero", "long" };
static const char *const WHEN[] = { "before", "during", "after" };
static const char *const DESCRIPTOR[] = { "empty", "ready", "none" };
static const char *const MASK[] = { "open", "shut" };

static volatile sig_atomic_t usr1, usr2;
static void on_usr1(int s) { (void)s; usr1++; }
static void on_usr2(int s) { (void)s; usr2++; }

static double now(void) {
  struct timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);
  return t.tv_sec + t.tv_nsec / 1e9;
}

static sigset_t set(int mask) {
  sigset_t s;
  sigemptyset(&s);
  if (mask == SHUT) sigaddset(&s, SIGUSR1);
  return s;
}

static void block(int mask) {
  sigset_t s = set(mask);
  sigprocmask(SIG_SETMASK, &s, NULL);
}

static int pending(void) {
  sigset_t s;
  sigemptyset(&s);
  sigpending(&s);
  return sigismember(&s, SIGUSR1) == 1;
}

static int call(int function, int fd, const struct timespec *timeout, const sigset_t *mask) {
  if (function == PSELECT) {
    fd_set r;
    FD_ZERO(&r);
    if (fd < 0) return pselect(0, NULL, NULL, NULL, timeout, mask);
    FD_SET(fd, &r);
    int n = pselect(fd + 1, &r, NULL, NULL, timeout, mask);
    if (n > 0 && !FD_ISSET(fd, &r)) return -9;
    return n;
  }
  if (fd < 0) return ppoll(NULL, 0, timeout, mask);
  struct pollfd p = { fd, POLLIN, 0 };
  int n = ppoll(&p, 1, timeout, mask);
  if (n > 0 && p.revents != POLLIN) return -9;
  return n;
}

static const char *result(int r) {
  static char b[64];
  if (r != -1) snprintf(b, sizeof b, "%d", r);
  else snprintf(b, sizeof b, "-1 %s", errno == EINTR ? "EINTR" : strerror(errno));
  return b;
}

struct helper { pid_t pid; int ack; };

static struct helper help(int signal_ms, int grace_ms, int wake_fd) {
  int a[2];
  if (pipe(a)) exit(2);
  pid_t parent = getpid();
  pid_t pid = fork();
  if (pid < 0) { printf("fork: %s\n", strerror(errno)); exit(3); }
  if (pid == 0) {
    close(a[1]);
    if (signal_ms >= 0) {
      usleep((useconds_t)signal_ms * 1000);
      kill(parent, SIGUSR1);
    }
    struct pollfd p = { a[0], POLLIN, 0 };
    int woke = 0, wait = grace_ms;
    for (int i = 0; i < 50; i++) {
      int r = poll(&p, 1, wait);
      if (r != 0) break;
      woke = 1;
      if (wake_fd >= 0) {
        if (i == 0) write(wake_fd, "x", 1);
      } else {
        kill(parent, SIGUSR2);
      }
      wait = 200;
    }
    _exit(woke);
  }
  close(a[0]);
  return (struct helper){ pid, a[1] };
}

static int done(struct helper h) {
  int st = 0;
  write(h.ack, "a", 1);
  close(h.ack);
  while (waitpid(h.pid, &st, 0) < 0 && errno == EINTR) {}
  return WIFEXITED(st) ? WEXITSTATUS(st) : -1;
}

static void row(int function, int timeout, int when, int descriptor, int mask) {
  int q[2];
  if (pipe(q)) exit(2);
  if (descriptor == READY) write(q[1], "r", 1);
  usr1 = usr2 = 0;
  block(SHUT);
  sigset_t during = set(mask);
  struct timespec t = { timeout == LONG ? 20 : 0, 0 };
  int waits = timeout != ZERO && descriptor != READY;
  int wakes = mask == OPEN && when != AFTER;
  if (when == BEFORE) kill(getpid(), SIGUSR1);
  struct helper h = help(when == DURING ? 60 : -1, waits && !wakes ? 150 : 3000, descriptor == NONE ? -1 : q[1]);
  int r = call(function, descriptor == NONE ? -1 : q[0], timeout == FOREVER ? NULL : &t, &during);
  int e = errno;
  int handled = usr1;
  int stop = done(h);
  if (when == AFTER) kill(getpid(), SIGUSR1);
  int left = pending();
  block(OPEN);
  errno = e;
  printf("%s %s %s %s %s: %s handled=%d pending=%d total=%d helper=%s\n", FUNCTION[function], TIMEOUT[timeout], WHEN[when], DESCRIPTOR[descriptor], MASK[mask], result(r), handled, left, (int)usr1, stop == 0 ? "no" : stop == 1 ? "yes" : "?");
  close(q[0]);
  close(q[1]);
}

static void matrix(void) {
  for (int f = PSELECT; f <= PPOLL; f++)
    for (int m = OPEN; m <= SHUT; m++)
      for (int t = FOREVER; t <= LONG; t++)
        for (int w = BEFORE; w <= AFTER; w++)
          for (int d = EMPTY; d <= NONE; d++)
            row(f, t, w, d, m);
}

static void old_mask(void) {
  for (int f = PSELECT; f <= PPOLL; f++) {
    for (int t = FOREVER; t <= LONG; t += LONG) {
      int q[2];
      if (pipe(q)) exit(2);
      usr1 = usr2 = 0;
      block(OPEN);
      sigset_t shut = set(SHUT);
      struct timespec ts = { 20, 0 };
      struct helper h = help(60, 150, q[1]);
      int r = call(f, q[0], t == FOREVER ? NULL : &ts, &shut);
      int e = errno;
      int stop = done(h);
      errno = e;
      printf("%s %s held by the call's mask: %s total=%d helper=%s\n", FUNCTION[f], TIMEOUT[t], result(r), (int)usr1, stop == 1 ? "yes" : "no");
      close(q[0]);
      close(q[1]);
    }
    for (int m = OPEN; m <= SHUT; m++) {
      int q[2];
      if (pipe(q)) exit(2);
      usr1 = usr2 = 0;
      block(m);
      struct helper h = help(60, m == OPEN ? 3000 : 150, q[1]);
      int r = call(f, q[0], NULL, NULL);
      int e = errno;
      int handled = usr1;
      int stop = done(h);
      block(OPEN);
      errno = e;
      printf("%s forever no mask, process %s: %s handled=%d total=%d helper=%s\n", FUNCTION[f], MASK[m], result(r), handled, (int)usr1, stop == 1 ? "yes" : "no");
      close(q[0]);
      close(q[1]);
    }
  }
}

static void expiry(void) {
  block(SHUT);
  sigset_t open = set(OPEN);
  struct timespec t = { 0, 250000000 };
  for (int f = PSELECT; f <= PPOLL; f++)
    for (int d = EMPTY; d <= NONE; d += NONE) {
      int q[2];
      if (pipe(q)) exit(2);
      double at = now();
      int r = call(f, d == NONE ? -1 : q[0], &t, &open);
      double took = now() - at;
      printf("%s 250 ms %s, no signal: %s waited=%d\n", FUNCTION[f], DESCRIPTOR[d], result(r), took >= 0.245 && took < 10);
      close(q[0]);
      close(q[1]);
    }
}

#define MANY 8

static void many(void) {
  int q[MANY][2];
  sigset_t open = set(OPEN);
  for (int i = 0; i < MANY; i++) {
    if (pipe(q[i])) exit(2);
    write(q[i][1], "m", 1);
  }
  block(SHUT);
  usr1 = 0;
  kill(getpid(), SIGUSR1);
  fd_set r, w;
  FD_ZERO(&r);
  FD_ZERO(&w);
  int top = 0;
  for (int i = 0; i < MANY; i++) {
    FD_SET(q[i][0], &r);
    FD_SET(q[i][1], &w);
    if (q[i][1] > top) top = q[i][1];
  }
  int n = pselect(top + 1, &r, &w, NULL, NULL, &open);
  int in = 0, out = 0;
  for (int i = 0; i < MANY; i++) {
    in += FD_ISSET(q[i][0], &r) != 0;
    out += FD_ISSET(q[i][1], &w) != 0;
  }
  printf("pselect forever, all ready: %s read=%d write=%d handled=%d\n", result(n), in, out, (int)usr1);
  struct pollfd p[2 * MANY];
  for (int i = 0; i < MANY; i++) {
    p[2 * i] = (struct pollfd){ q[i][0], POLLIN, 0 };
    p[2 * i + 1] = (struct pollfd){ q[i][1], POLLOUT, 0 };
  }
  n = ppoll(p, 2 * MANY, NULL, &open);
  in = out = 0;
  for (int i = 0; i < MANY; i++) {
    in += p[2 * i].revents == POLLIN;
    out += p[2 * i + 1].revents == POLLOUT;
  }
  printf("ppoll forever, all ready: %s read=%d write=%d handled=%d\n", result(n), in, out, (int)usr1);
  char c;
  for (int i = 0; i < MANY; i++) if (i != 5) read(q[i][0], &c, 1);
  FD_ZERO(&r);
  for (int i = 0; i < MANY; i++) FD_SET(q[i][0], &r);
  n = pselect(top + 1, &r, NULL, NULL, NULL, &open);
  printf("pselect forever, one of %d ready: %s it=%d handled=%d\n", MANY, result(n), FD_ISSET(q[5][0], &r) != 0, (int)usr1);
  n = ppoll(p, 1, &(struct timespec){ 0, 0 }, &(sigset_t){ 0 });
  int first = usr1;
  printf("ppoll zero, empty, then the pending signal: %s handled=%d\n", result(n), first);
  for (int i = 0; i < MANY; i++) {
    close(q[i][0]);
    close(q[i][1]);
  }
  int gone = q[0][0];
  struct pollfd bad = { gone, POLLIN, 0 };
  n = ppoll(&bad, 1, NULL, &open);
  printf("ppoll forever, closed descriptor: %s nval=%d\n", result(n), bad.revents == POLLNVAL);
  FD_ZERO(&r);
  FD_SET(gone, &r);
  n = pselect(gone + 1, &r, NULL, NULL, NULL, &open);
  printf("pselect forever, closed descriptor: -1 %s\n", n == -1 && errno == EBADF ? "EBADF" : result(n));
  block(OPEN);
}

static void race(int function, int rounds) {
  sigset_t open = set(OPEN), shut = set(SHUT);
  int lost_byte = 0, lost_signal = 0, odd = 0, bytes = 0, signals = 0;
  for (int i = 0; i < rounds; i++) {
    int q[2];
    if (pipe(q)) exit(2);
    block(SHUT);
    usr1 = 0;
    pid_t parent = getpid();
    pid_t pid = fork();
    if (pid == 0) {
      usleep((useconds_t)(i % 10) * 3000);
      if (i & 1) kill(parent, SIGUSR1);
      write(q[1], "x", 1);
      if (!(i & 1)) kill(parent, SIGUSR1);
      _exit(0);
    }
    int r = call(function, q[0], NULL, &open);
    int e = errno;
    int st;
    while (waitpid(pid, &st, 0) < 0 && errno == EINTR) {}
    if (r == 1) {
      bytes++;
    } else if (r == -1 && e == EINTR && usr1 == 1) {
      signals++;
    } else {
      odd++;
    }
    struct timespec zero = { 0, 0 };
    if (call(function, q[0], &zero, &shut) != 1) lost_byte++;
    block(OPEN);
    if (usr1 != 1) lost_signal++;
    close(q[0]);
    close(q[1]);
  }
  printf("%s race: rounds=%d odd=%d lost bytes=%d lost signals=%d\n", function == PSELECT ? "pselect" : "ppoll", rounds, odd, lost_byte, lost_signal);
  fprintf(stderr, "%s race: %d ended on the byte, %d on the signal\n", FUNCTION[function], bytes, signals);
}

static int idle(int function) {
  int q[2];
  if (pipe(q)) return 2;
  block(SHUT);
  sigset_t open = set(OPEN);
  FILE *f = fopen("/tmp/r48.idle", "w");
  if (!f) return 4;
  fprintf(f, "%d\n", (int)getpid());
  fclose(f);
  int r = call(function, q[0], NULL, &open);
  printf("%s idle: %s handled=%d\n", FUNCTION[function], result(r), (int)usr1);
  return 0;
}

int main(int argc, char **argv) {
  setvbuf(stdout, NULL, _IONBF, 0);
  struct sigaction sa;
  memset(&sa, 0, sizeof sa);
  sa.sa_handler = on_usr1;
  sigaction(SIGUSR1, &sa, NULL);
  sa.sa_handler = on_usr2;
  sigaction(SIGUSR2, &sa, NULL);
  if (argc > 2 && !strcmp(argv[1], "idle")) return idle(strcmp(argv[2], "ppoll") ? PSELECT : PPOLL);
  matrix();
  old_mask();
  expiry();
  many();
  race(PSELECT, 40);
  race(PPOLL, 40);
  printf("r48 done\n");
  return 0;
}
