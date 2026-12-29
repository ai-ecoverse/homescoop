#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <pthread.h>
#include <spawn.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/time.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

enum { POLL, PPOLL, MASKED, CALLS };
enum { ALONE, TWICE, IDLE, READY_AFTER, READY_BEFORE, NEIGHBOURS };
static const char *const CALL[] = { "poll", "ppoll", "ppoll with a mask" };
static const char *const NEIGHBOUR[] = { "alone", "twice", "next to an idle pipe", "before a ready pipe", "after a ready pipe" };

static const char *rev(int r) {
  static char b[8][64];
  static int k;
  char *o = b[k++ % 8];
  o[0] = 0;
  if (r & POLLIN) strcat(o, "|POLLIN");
  if (r & POLLOUT) strcat(o, "|POLLOUT");
  if (r & POLLERR) strcat(o, "|POLLERR");
  if (r & POLLHUP) strcat(o, "|POLLHUP");
  if (r & POLLNVAL) strcat(o, "|POLLNVAL");
  return o[0] ? o + 1 : "0";
}

static int call(int how, struct pollfd *p, nfds_t n, int ms) {
  sigset_t empty;
  sigemptyset(&empty);
  struct timespec t = { ms / 1000, ms % 1000 * 1000000L };
  if (how == POLL) return poll(p, n, ms);
  return ppoll(p, n, ms < 0 ? NULL : &t, how == MASKED ? &empty : NULL);
}

static int idle[2], ready[2], peer = -1;

static int made(int fd, int other) {
  peer = other;
  return fd;
}

static int fifo_writer(int keep) {
  unlink("r54fifo");
  mkfifo("r54fifo", 0600);
  int r = open("r54fifo", O_RDONLY | O_NONBLOCK);
  int w = open("r54fifo", O_WRONLY);
  if (keep) return made(w, r);
  close(r);
  return made(w, -1);
}

static int file(int flags) {
  close(open("r54file", O_WRONLY | O_CREAT, 0600));
  return made(open("r54file", flags), -1);
}

static int descriptor(int kind) {
  int p[2];
  static char block[4096];
  if (kind < 7) pipe(p);
  else if (kind >= 12 && kind <= 15) socketpair(AF_UNIX, SOCK_STREAM, 0, p);
  switch (kind) {
    case 0: return made(p[0], p[1]);
    case 1: write(p[1], "x", 1); return made(p[0], p[1]);
    case 2: close(p[1]); return made(p[0], -1);
    case 3: write(p[1], "x", 1); close(p[1]); return made(p[0], -1);
    case 4: return made(p[1], p[0]);
    case 5:
      fcntl(p[1], F_SETFL, O_NONBLOCK);
      while (write(p[1], block, sizeof block) > 0) {}
      return made(p[1], p[0]);
    case 6: close(p[0]); return made(p[1], -1);
    case 7: return fifo_writer(1);
    case 8: return fifo_writer(0);
    case 9: return file(O_WRONLY);
    case 10: return file(O_RDONLY);
    case 11: return file(O_RDWR);
    case 12: return made(p[0], p[1]);
    case 13: write(p[1], "x", 1); return made(p[0], p[1]);
    case 14: close(p[1]); return made(p[0], -1);
    case 15: shutdown(p[1], SHUT_WR); return made(p[0], p[1]);
    case 16: return made(open("/dev/null", O_WRONLY), -1);
    case 17: return made(200, -1);
    default: return made(100, -1);
  }
}

static const char *const KIND[] = {
  "empty pipe", "pipe with a byte", "empty pipe, writer gone", "pipe with a byte, writer gone",
  "pipe's write end", "full pipe's write end", "pipe's write end, reader gone",
  "FIFO's write end", "FIFO's write end, reader gone",
  "write-only file", "read-only file", "read-write file",
  "socket", "socket with a byte", "socket, peer gone", "socket, peer sends no more",
  "write-only /dev/null", "closed descriptor", "inherited write-only file",
};

static void answers(int kind) {
  static const short EVENTS[] = { 0, POLLIN, POLLOUT, POLLIN | POLLOUT };
  int fd = descriptor(kind);
  for (int e = 0; e < 4; e++) {
    int first = -1;
    for (int how = 0; how < CALLS; how++)
      for (int near = 0; near < NEIGHBOURS; near++)
        for (int ms = 0; ms <= 30; ms += 30) {
          struct pollfd p[2] = { { fd, EVENTS[e], 0 }, { fd, EVENTS[e], 0 } };
          int at = 0;
          if (near == IDLE) p[1] = (struct pollfd){ idle[0], POLLIN, 0 };
          if (near == READY_AFTER) p[1] = (struct pollfd){ ready[0], POLLIN, 0 };
          if (near == READY_BEFORE) p[at++] = (struct pollfd){ ready[0], POLLIN, 0 };
          int r = call(how, p, near == ALONE ? 1 : 2, ms);
          int got = p[at].revents, other = p[!at].revents;
          int want = near == ALONE || near == IDLE ? 0 : near == TWICE ? got : POLLIN;
          if (first < 0) {
            first = got;
            printf("%s, asked for %s: %s\n", KIND[kind], rev(EVENTS[e]), rev(got));
          }
          if (got != first || (near != ALONE && other != want) || r != !!got + !!want)
            printf("  %s %s, %d ms: %d %s, other %s\n", CALL[how], NEIGHBOUR[near], ms, r, rev(got), near == ALONE ? "none" : rev(other));
        }
  }
  if (kind != 17) close(fd);
  if (peer >= 0) close(peer);
}

static void inherited(const char *self) {
  extern char **environ;
  char *argv[] = { "r54", "inherited", NULL };
  posix_spawn_file_actions_t actions;
  posix_spawn_file_actions_init(&actions);
  posix_spawn_file_actions_adddup2(&actions, file(O_WRONLY), 100);
  pid_t pid;
  int status = -1, e = posix_spawnp(&pid, self, &actions, NULL, argv, environ);
  if (e) printf("spawn: %s\n", strerror(e));
  else waitpid(pid, &status, 0);
  if (status) printf("child: %d\n", status);
}

static volatile sig_atomic_t handled;
static void on_signal(int s) { (void)s; handled++; }

static const char *result(int r) {
  static char b[64];
  if (r >= 0) snprintf(b, sizeof b, "%d", r);
  else snprintf(b, sizeof b, "-1 %s", errno == EINTR ? "EINTR" : strerror(errno));
  return b;
}

static int pending(void) {
  sigset_t s;
  sigemptyset(&s);
  sigpending(&s);
  return sigismember(&s, SIGUSR1) == 1;
}

static void *write_later(void *fd) {
  usleep(200000);
  write(*(int *)fd, "x", 1);
  return NULL;
}

static void signals(void) {
  struct sigaction sa;
  memset(&sa, 0, sizeof sa);
  sa.sa_handler = on_signal;
  sigaction(SIGUSR1, &sa, NULL);
  sigaction(SIGALRM, &sa, NULL);
  sigset_t usr1;
  sigemptyset(&usr1);
  sigaddset(&usr1, SIGUSR1);
  for (int how = 0; how < CALLS; how++) {
    struct pollfd p[2] = { { idle[0], POLLIN, 0 }, { idle[0], 0, 0 } };
    struct itimerval t = { { 0, 0 }, { 0, 200000 } };
    handled = 0;
    setitimer(ITIMER_REAL, &t, NULL);
    int r = call(how, p, 2, -1);
    printf("%s without a timeout, signal: %s, handler %d\n", CALL[how], result(r), (int)handled);
    int late[2];
    pipe(late);
    p[0].fd = p[1].fd = late[0];
    pthread_t w;
    pthread_create(&w, NULL, write_later, &late[1]);
    r = call(how, p, 2, -1);
    pthread_join(w, NULL);
    printf("%s without a timeout, byte later: %s %s %s\n", CALL[how], result(r), rev(p[0].revents), rev(p[1].revents));
    close(late[0]);
    close(late[1]);
  }
  sigprocmask(SIG_BLOCK, &usr1, NULL);
  static const int KINDS[] = { 1, 6, 9, 17 };
  for (int i = 0; i < 4; i++)
    for (int near = 0; near < 2; near++) {
      int fd = descriptor(KINDS[i]);
      struct pollfd p[2] = { { fd, POLLIN, 0 }, { idle[0], POLLIN, 0 } };
      handled = 0;
      kill(getpid(), SIGUSR1);
      int r = call(MASKED, p, near + 1, 2000);
      printf("%s%s, signal pending: %s %s, handler %d, pending %d\n", KIND[KINDS[i]], near ? " and an idle pipe" : "", result(r), rev(p[0].revents), (int)handled, pending());
      sigprocmask(SIG_UNBLOCK, &usr1, NULL);
      sigprocmask(SIG_BLOCK, &usr1, NULL);
      if (KINDS[i] < 17) close(fd);
      if (peer >= 0) close(peer);
    }
  sigprocmask(SIG_UNBLOCK, &usr1, NULL);
}

#ifdef __wasi__
#include <wasi/api.h>

static int asked, polled, interrupt;

__wasi_errno_t __real___wasi_fd_fdstat_get(__wasi_fd_t fd, __wasi_fdstat_t *st);
__wasi_errno_t __wrap___wasi_fd_fdstat_get(__wasi_fd_t fd, __wasi_fdstat_t *st) {
  asked++;
  if (interrupt) {
    interrupt = 0;
    raise(SIGUSR1);
  }
  return __real___wasi_fd_fdstat_get(fd, st);
}

__wasi_errno_t __real___wasi_poll_oneoff(const __wasi_subscription_t *in, __wasi_event_t *out, __wasi_size_t n, __wasi_size_t *nevents);
__wasi_errno_t __wrap___wasi_poll_oneoff(const __wasi_subscription_t *in, __wasi_event_t *out, __wasi_size_t n, __wasi_size_t *nevents) {
  polled++;
  return __real___wasi_poll_oneoff(in, out, n, nevents);
}

static void count(const char *what, int how, struct pollfd *p, nfds_t n, int ms) {
  asked = polled = 0;
  int r = call(how, p, n, ms);
  int a = asked, w = polled;
  printf("%s, %s: %d, asked %d, polled %d\n", CALL[how], what, r, a, w);
}

static void counts(void) {
  int sv[2], gone[2], out[2];
  socketpair(AF_UNIX, SOCK_STREAM, 0, sv);
  socketpair(AF_UNIX, SOCK_STREAM, 0, gone);
  close(gone[1]);
  pipe(out);
  for (int how = 0; how < CALLS; how++) {
    struct pollfd p[4] = { { sv[0], POLLIN, 0 }, { sv[0], 0, 0 }, { idle[0], POLLIN, 0 }, { idle[0], 0, 0 } };
    count("socket twice, idle, 0 ms", how, p, 2, 0);
    count("socket twice, idle, 50 ms", how, p, 2, 50);
    count("socket and pipe twice, idle, 0 ms", how, p, 4, 0);
    write(sv[1], "x", 1);
    count("socket twice, readable", how, p, 2, 1000);
    count("socket and pipe twice, readable", how, p, 4, 1000);
    p[0].events = 0;
    count("socket without events, readable, 300 ms", how, p, 1, 300);
    char c;
    read(sv[0], &c, 1);
    struct pollfd g[2] = { { gone[0], POLLIN, 0 }, { gone[0], POLLOUT, 0 } };
    count("socket twice, peer gone", how, g, 2, 1000);
    struct pollfd o = { out[1], POLLOUT, 0 };
    count("pipe, writable", how, &o, 1, 1000);
  }
  struct sigaction sa;
  memset(&sa, 0, sizeof sa);
  sa.sa_handler = on_signal;
  sigaction(SIGUSR1, &sa, NULL);
  for (int how = 0; how < CALLS; how++) {
    struct pollfd p = { idle[0], POLLIN, 0 };
    handled = 0;
    interrupt = 1;
    int r = call(how, &p, 1, 1000);
    interrupt = 0;
    printf("%s, signal while it asks: %s, handler %d\n", CALL[how], result(r), (int)handled);
  }
}
#endif

int main(int argc, char **argv) {
  setvbuf(stdout, NULL, _IONBF, 0);
  signal(SIGPIPE, SIG_IGN);
  pipe(idle);
  pipe(ready);
  write(ready[1], "x", 1);
  const char *mode = argc > 1 ? argv[1] : "answers";
  if (!strcmp(mode, "answers"))
    for (int kind = 0; kind < 18; kind++) answers(kind);
  if (!strcmp(mode, "answers")) inherited(argv[0]);
  if (!strcmp(mode, "inherited")) {
    answers(18);
    return 0;
  }
  if (!strcmp(mode, "signals")) signals();
#ifdef __wasi__
  if (!strcmp(mode, "counts")) counts();
#endif
  printf("r54 done\n");
  return 0;
}
