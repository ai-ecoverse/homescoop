#define _GNU_SOURCE
#include <errno.h>
#include <poll.h>
#include <signal.h>
#include <stdio.h>
#include <string.h>
#include <sys/socket.h>
#include <unistd.h>
#if defined(__wasi__) && defined(__PIC__)
#include <dlfcn.h>
#endif

static const char *read_side(int fd) {
  static char b[4][16];
  static int k;
  char *o = b[k++ % 4];
  struct pollfd p = { fd, POLLIN, 0 };
  if (poll(&p, 1, 300) == 0) return "waits";
  ssize_t n = read(fd, o, 15);
  if (n < 0) return strerror(errno);
  o[n] = 0;
  return n ? o : "end";
}

static void row(const char *name, int (*call)(int, int), int how) {
  int s[2];
  socketpair(AF_UNIX, SOCK_STREAM, 0, s);
  errno = 0;
  int r = call(s[0], how), e = errno;
  printf("%s: %d%s%s, ", name, r, r ? " " : "", r ? strerror(e) : "");
  const char *own = read_side(s[0]), *peer = read_side(s[1]);
  ssize_t w = write(s[0], "x", 1);
  printf("own side %s, peer %s, write %s\n", own, peer, w == 1 ? "works" : strerror(errno));
  close(s[0]);
  close(s[1]);
}

static int direct(int fd, int how) { return shutdown(fd, how); }

#ifdef R56_OLD
int old_names(int fd, int how);
int old_number(int fd, int how);
#endif

int main(void) {
  setvbuf(stdout, NULL, _IONBF, 0);
  signal(SIGPIPE, SIG_IGN);
  printf("SHUT_RD %d, SHUT_WR %d, SHUT_RDWR %d\n", SHUT_RD, SHUT_WR, SHUT_RDWR);
  row("0", direct, 0);
  row("1", direct, 1);
  row("2", direct, 2);
  row("3", direct, 3);
  row("-1", direct, -1);
  row("SHUT_RD", direct, SHUT_RD);
  row("SHUT_WR", direct, SHUT_WR);
  row("SHUT_RDWR", direct, SHUT_RDWR);
  row("SHUT_WR through a pointer", shutdown, SHUT_WR);
  errno = 0;
  int r = shutdown(200, SHUT_WR);
  printf("closed descriptor: %d %s\n", r, strerror(errno));
  int p[2];
  pipe(p);
  errno = 0;
  r = shutdown(p[0], SHUT_WR);
  printf("pipe: %d %s\n", r, strerror(errno));
#ifdef R56_OLD
  row("old object, its SHUT_RD", old_names, 0);
  row("old object, its SHUT_WR", old_names, 1);
  row("old object, its SHUT_RDWR", old_names, 2);
  row("old object, 1", old_number, 1);
  row("old object, 2", old_number, 2);
#if defined(__wasi__) && defined(__PIC__)
  void *h = dlopen("/tmp/libr56-lib.so", RTLD_NOW);
  if (!h) printf("dlopen: %s\n", dlerror());
  else row("side module, 1", (int (*)(int, int))dlsym(h, "side_shutdown"), 1);
#endif
#endif
  printf("r56 done\n");
  return 0;
}
