export const WAITS = `#define _GNU_SOURCE
#include <errno.h>
#include <poll.h>
#include <spawn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/select.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>
extern char **environ;
static int now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return (int)(t.tv_sec * 1000 + t.tv_nsec / 1000000); }
static int wait_fd(int fd, int ms) {
  struct timespec ts = {ms / 1000, (ms % 1000) * 1000000L};
  struct timeval tv = {ms / 1000, (ms % 1000) * 1000};
  struct pollfd p = {fd, POLLIN, 0};
  fd_set r;
  FD_ZERO(&r);
  FD_SET(fd, &r);
  (void)ts; (void)tv; (void)p;
#if defined(USE_poll)
  return poll(&p, 1, ms);
#elif defined(USE_ppoll)
  return ppoll(&p, 1, ms < 0 ? NULL : &ts, NULL);
#elif defined(USE_select)
  return select(fd + 1, &r, NULL, NULL, ms < 0 ? NULL : &tv);
#else
  return pselect(fd + 1, &r, NULL, NULL, ms < 0 ? NULL : &ts, NULL);
#endif
}
static int spawn_child(char *self, pid_t *pid) {
  int q[2];
  if (pipe(q)) exit(3);
  posix_spawn_file_actions_t fa;
  posix_spawn_file_actions_init(&fa);
  posix_spawn_file_actions_adddup2(&fa, q[1], 1);
  posix_spawn_file_actions_addclose(&fa, q[0]);
  posix_spawn_file_actions_addclose(&fa, q[1]);
  char *av[] = {self, "child", "x", NULL};
  int e = posix_spawnp(pid, self, &fa, NULL, av, environ);
  if (e) {
    printf("spawn %s\\n", strerror(e));
    exit(4);
  }
  close(q[1]);
  return q[0];
}
#ifdef USE_select
static void more(char *self) {
  int a[2], b[2];
  if (pipe(a) || pipe(b)) exit(3);
  struct timeval tv = {0, 300000};
  int t = now();
  int r = select(0, NULL, NULL, NULL, &tv);
  printf("sleep %d %s\\n", r, now() - t >= 280 ? "waited" : "at-once");
  if (write(b[1], "x", 1) != 1) exit(3);
  fd_set rd, wr;
  FD_ZERO(&rd);
  FD_ZERO(&wr);
  FD_SET(a[0], &rd);
  FD_SET(b[0], &rd);
  FD_SET(b[1], &wr);
  r = select(b[1] + 1, &rd, &wr, NULL, NULL);
  printf("two %d a=%d b=%d w=%d\\n", r, !!FD_ISSET(a[0], &rd), !!FD_ISSET(b[0], &rd), !!FD_ISSET(b[1], &wr));
  tv = (struct timeval){0, 0};
  FD_ZERO(&rd);
  FD_SET(a[0], &rd);
  r = select(a[0] + 1, &rd, NULL, NULL, &tv);
  printf("zero %d %d\\n", r, !!FD_ISSET(a[0], &rd));
  close(a[0]);
  FD_ZERO(&rd);
  FD_SET(a[0], &rd);
  errno = 0;
  r = select(a[0] + 1, &rd, NULL, NULL, &tv);
  printf("closed %d %s\\n", r, errno == EBADF ? "EBADF" : "other");
  errno = 0;
  tv = (struct timeval){-1, 0};
  r = select(0, NULL, NULL, NULL, &tv);
  printf("negative %d %s\\n", r, errno == EINVAL ? "EINVAL" : "other");
  int h[2];
  if (pipe(h)) exit(3);
  close(h[1]);
  fd_set ex;
  FD_ZERO(&ex);
  FD_SET(h[0], &ex);
  tv = (struct timeval){0, 300000};
  t = now();
  r = select(h[0] + 1, NULL, NULL, &ex, &tv);
  printf("hangup %d %s\\n", r, now() - t >= 280 ? "waited" : "at-once");
  pid_t pid;
  int fd = spawn_child(self, &pid);
  FD_ZERO(&rd);
  FD_SET(fd, &rd);
  FD_ZERO(&ex);
  FD_SET(h[0], &ex);
  t = now();
  r = select((fd > h[0] ? fd : h[0]) + 1, &rd, NULL, &ex, NULL);
  printf("hangup-child %d %s child=%d\\n", r, now() - t >= 200 ? "waited" : "at-once", !!FD_ISSET(fd, &rd));
  waitpid(pid, NULL, 0);
}
#endif
int main(int argc, char **argv) {
  if (argc > 2) {
    usleep(600000);
    return write(1, "hi\\n", 3) != 3;
  }
#ifdef USE_select
  if (argc > 1 && !strcmp(argv[1], "more")) {
    more(argv[0]);
    return 0;
  }
#endif
  int p[2];
  if (pipe(p)) return 3;
  int t = now();
  int r = wait_fd(p[0], 400);
  printf("timeout %d %s\\n", r, now() - t >= 380 ? "waited" : "at-once");
  if (write(p[1], "x", 1) != 1) return 3;
  t = now();
  r = wait_fd(p[0], 8000);
  printf("ready %d %s\\n", r, now() - t >= 4000 ? "waited" : "at-once");
  for (int ms = 8000; ms; ms = ms > 0 ? -1 : 0) {
    pid_t pid;
    int fd = spawn_child(argv[0], &pid);
    t = now();
    r = wait_fd(fd, ms);
    int d = now() - t, st;
    char buf[8] = "";
    if (r > 0 && read(fd, buf, 3) == 3) buf[2] = 0;
    waitpid(pid, &st, 0);
    printf("%s %d %s %s\\n", ms > 0 ? "child" : "forever", r, d >= 200 ? "waited" : "at-once", r > 0 ? buf : "-");
    close(fd);
  }
  return 0;
}
`;

export const LAYOUT = `#include <emscripten/stack.h>
#include <stdint.h>
#include <stdio.h>
static int data = 41;
int main(int argc, char **argv) {
  (void)argv;
  data += argc;
  printf("%s %d\\n", emscripten_stack_get_base() <= (uintptr_t)&data ? "stack-first" : "data-first", data);
  return 0;
}
`;

export const DEEP = `#include <stdio.h>
#include <stdlib.h>
static char data[65536] = "data";
__attribute__((noinline)) static int down(volatile char *p, int n) {
  volatile char b[1000];
  b[n % 1000] = 0x55;
  return n ? down(b, n - 1) + b[1] : p[0];
}
int main(int argc, char **argv) {
  int depth = argc > 1 ? atoi(argv[1]) : 1, changed = 0;
  int r = down(data, depth);
  for (int i = 4; i < 65536; i++) changed += data[i] != 0;
  printf("depth %d: %s\\n", depth, changed ? "data changed" : "data intact");
  return r == -1;
}
`;

export const HANGUP = `#include <errno.h>
#include <poll.h>
#include <stdio.h>
#include <sys/select.h>
#include <unistd.h>
int shim_select(int, fd_set *, fd_set *, fd_set *, struct timeval *);
static int calls, late;
int stand_in_poll(struct pollfd *fds, nfds_t n, int timeout) {
  printf(" poll(");
  for (nfds_t i = 0; i < n; i++) {
    printf("%s%d", i ? " " : "", fds[i].fd < 0 ? -1 : (int)i);
    fds[i].revents = 0;
  }
  printf(", %s)", timeout < 0 ? "none" : timeout == 0 ? "0" : timeout <= 5000 ? "left" : "more");
  if (++calls == 1) fds[0].revents = POLLHUP;
  else if (n > 1) fds[1].revents = fds[1].events;
  else usleep(1000);
  if (calls == 1 && late) usleep(late * 1000);
  return calls == 1 || n > 1;
}
static void row(const char *what, int write_end, int with_other, struct timeval *tv) {
  int p[2], q[2];
  if (pipe(p) || pipe(q)) return;
  fd_set r, w, e;
  FD_ZERO(&r);
  FD_ZERO(&w);
  FD_ZERO(&e);
  FD_SET(p[0], write_end ? &w : &e);
  if (with_other) FD_SET(q[0], &r);
  calls = 0;
  printf("%s:", what);
  int got = shim_select(q[1] + 1, &r, &w, &e, tv);
  printf(" = %d, hung-up %d, other %d\\n", got, FD_ISSET(p[0], &w) || FD_ISSET(p[0], &e), !!FD_ISSET(q[0], &r));
  close(p[0]); close(p[1]); close(q[0]); close(q[1]);
}
int main(void) {
  row("efds, 5 s", 0, 0, &(struct timeval){5, 0});
  row("wfds, 5 s", 1, 0, &(struct timeval){5, 0});
  row("efds and another, no timeout", 0, 1, NULL);
  row("wfds and another, no timeout", 1, 1, NULL);
  late = 30;
  row("efds, 20 ms, the time is up", 0, 0, &(struct timeval){0, 20000});
  return 0;
}
`;

export const HANGUP_WANT = [
  'efds, 5 s: poll(0, left) poll(-1, left) = 0, hung-up 0, other 0',
  'wfds, 5 s: poll(0, left) poll(-1, left) = 0, hung-up 0, other 0',
  'efds and another, no timeout: poll(0 1, none) poll(-1 1, none) = 1, hung-up 0, other 1',
  'wfds and another, no timeout: poll(0 1, none) poll(-1 1, none) = 1, hung-up 0, other 1',
  'efds, 20 ms, the time is up: poll(0, left) poll(-1, 0) = 0, hung-up 0, other 0',
];

export const PAUSE = `#include <errno.h>
#include <signal.h>
#include <spawn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>
extern char **environ;
static volatile sig_atomic_t got;
static void on_signal(int sig) { got = sig; }
static int now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return (int)(t.tv_sec * 1000 + t.tv_nsec / 1000000); }
int main(int argc, char **argv) {
  if (argc > 1) {
    usleep(600000);
    return kill(atoi(argv[1]), SIGUSR1);
  }
  char self[16];
  snprintf(self, sizeof self, "%d", (int)getpid());
  char *av[] = {argv[0], self, NULL};
  pid_t pid;
  signal(SIGUSR1, on_signal);
  int t = now();
  int e = posix_spawnp(&pid, argv[0], NULL, NULL, av, environ);
  if (e) {
    printf("spawn %s\\n", strerror(e));
    return 4;
  }
  errno = 0;
  int r = pause(), err = errno, d = now() - t, sig = got;
  waitpid(pid, NULL, 0);
  printf("pause %d %s %s %s\\n", r, err == EINTR ? "EINTR" : "other", d >= 500 ? "waited" : "at-once", sig == SIGUSR1 ? "SIGUSR1" : "none");
  return 0;
}
`;

export const PAUSED = /^pause -1 EINTR waited SIGUSR1\n$/;
export const NO_PAUSE = /^pause -?\d+ \w+ at-once none\n$/;
export const CALLS = ['poll', 'ppoll', 'select', 'pselect'];
export const GOOD = ['timeout 0 waited', 'ready 1 at-once', 'child 1 waited hi', 'forever 1 waited hi'];
export const NOW = ['timeout 0 at-once', 'ready 1 at-once', 'child 0 at-once -', 'forever 0 at-once -'];
export const MORE = ['sleep 0 waited', 'two 2 a=0 b=1 w=1', 'zero 0 0', 'closed -1 EBADF', 'negative -1 EINVAL', 'hangup 0 waited', 'hangup-child 1 waited child=1'];
export const PREVIOUS = '@ai-ecoverse/wasm-emscripten@6.0.9-34';
