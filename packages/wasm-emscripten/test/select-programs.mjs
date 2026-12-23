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
#ifdef USE_select
static void more(void) {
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
}
#endif
int main(int argc, char **argv) {
  if (argc > 2) {
    usleep(600000);
    return write(1, "hi\\n", 3) != 3;
  }
#ifdef USE_select
  if (argc > 1 && !strcmp(argv[1], "more")) {
    more();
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
    int q[2];
    if (pipe(q)) return 3;
    posix_spawn_file_actions_t fa;
    posix_spawn_file_actions_init(&fa);
    posix_spawn_file_actions_adddup2(&fa, q[1], 1);
    posix_spawn_file_actions_addclose(&fa, q[0]);
    posix_spawn_file_actions_addclose(&fa, q[1]);
    char *av[] = {argv[0], "child", "x", NULL};
    pid_t pid;
    int e = posix_spawnp(&pid, argv[0], &fa, NULL, av, environ);
    if (e) {
      printf("spawn %s\\n", strerror(e));
      return 4;
    }
    close(q[1]);
    t = now();
    r = wait_fd(q[0], ms);
    int d = now() - t, st;
    char buf[8] = "";
    if (r > 0 && read(q[0], buf, 3) == 3) buf[2] = 0;
    waitpid(pid, &st, 0);
    printf("%s %d %s %s\\n", ms > 0 ? "child" : "forever", r, d >= 200 ? "waited" : "at-once", r > 0 ? buf : "-");
    close(q[0]);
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

export const CALLS = ['poll', 'ppoll', 'select', 'pselect'];
export const GOOD = ['timeout 0 waited', 'ready 1 at-once', 'child 1 waited hi', 'forever 1 waited hi'];
export const NOW = ['timeout 0 at-once', 'ready 1 at-once', 'child 0 at-once -', 'forever 0 at-once -'];
export const MORE = ['sleep 0 waited', 'two 2 a=0 b=1 w=1', 'zero 0 0', 'closed -1 EBADF', 'negative -1 EINVAL'];
export const PREVIOUS = '@ai-ecoverse/wasm-emscripten@6.0.9-34';
