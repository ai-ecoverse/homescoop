#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

#define TOTAL 300000

static const char *rev(short r) {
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

static void watch(const char *what, int fd) {
  struct pollfd p = { fd, POLLIN, 0 };
  int r = poll(&p, 1, 100);
  printf("%s: %d revents=%s\n", what, r, rev(p.revents));
}

static void take(const char *what, int fd, size_t n) {
  char b[64] = "";
  ssize_t k = read(fd, b, n < sizeof b - 1 ? n : sizeof b - 1);
  if (k < 0) printf("%s: -1 %s\n", what, strerror(errno));
  else printf("%s: %zd \"%.*s\"\n", what, k, (int)k, b);
}

static unsigned char at(size_t i) { return (unsigned char)(i * 7 + i / 251); }

static void writer(int fd) {
  static unsigned char b[7001];
  size_t sent = 0, step = 1;
  while (sent < TOTAL) {
    size_t n = step * 997 % sizeof b + 1;
    if (n > TOTAL - sent) n = TOTAL - sent;
    for (size_t i = 0; i < n; i++) b[i] = at(sent + i);
    ssize_t w = write(fd, b, n);
    if (w < 0) {
      if (errno == EINTR) continue;
      _exit(3);
    }
    sent += (size_t)w;
    step++;
  }
  _exit(0);
}

static void drain(const char *what, int fd, pid_t child) {
  static unsigned char b[65536];
  size_t total = 0, bad = 0, polls = 0;
  int hup_alone = 0, eof_read = 0, timeout = 0;
  for (;;) {
    struct pollfd p = { fd, POLLIN, 0 };
    int r = poll(&p, 1, 10000);
    polls++;
    if (r == 0) { timeout = 1; break; }
    if (r < 0) {
      if (errno == EINTR) continue;
      break;
    }
    if (p.revents & POLLIN) {
      ssize_t n = read(fd, b, sizeof b);
      if (n < 0) {
        if (errno == EINTR || errno == EAGAIN) continue;
        break;
      }
      if (n == 0) { eof_read = 1; break; }
      for (ssize_t i = 0; i < n; i++) if (b[i] != at(total + (size_t)i)) bad++;
      total += (size_t)n;
    } else if (p.revents & POLLHUP) {
      hup_alone = 1;
      break;
    } else {
      break;
    }
  }
  int st = -1;
  waitpid(child, &st, 0);
  printf("%s: total=%zu (want %d) bad=%zu ended_on_hup_alone=%d eof_read=%d timeout=%d child=%d polls_ok=%d\n", what, total, TOTAL, bad, hup_alone, eof_read, timeout, WIFEXITED(st) ? WEXITSTATUS(st) : -1, polls > 1);
}

static int stdin_mode(void) {
  struct pollfd p = { 0, POLLIN, 0 };
  short first = 0;
  for (int i = 0; i < 1000; i++) {
    p.revents = 0;
    int r = poll(&p, 1, 5000);
    if (r < 0 && errno == EINTR) continue;
    if (r <= 0) break;
    if (p.revents & (POLLHUP | POLLERR | POLLNVAL)) { first = p.revents; break; }
    struct timespec t = { 0, 10000000 };
    nanosleep(&t, NULL);
  }
  printf("stdin hup: revents=%s\n", rev(first));
  char b[64];
  size_t got = 0;
  for (;;) {
    ssize_t k = read(0, b + got, sizeof b - 1 - got);
    if (k < 0 && errno == EINTR) continue;
    if (k <= 0) break;
    got += (size_t)k;
    if (got == sizeof b - 1) break;
  }
  printf("stdin data: \"%.*s\"\n", (int)got, b);
  p.revents = 0;
  int r = poll(&p, 1, 100);
  printf("stdin after eof: %d revents=%s\n", r, rev(p.revents));
  return 0;
}

int main(int argc, char **argv) {
  setvbuf(stdout, NULL, _IONBF, 0);
  signal(SIGPIPE, SIG_IGN);
  if (argc > 1 && !strcmp(argv[1], "stdin")) return stdin_mode();
  mkdir("/tmp/r47p", 0755);
  unlink("/tmp/r47p/f1");
  unlink("/tmp/r47p/f2");
  unlink("/tmp/r47p/f3");

  int q[2];
  if (pipe(q)) return 2;
  write(q[1], "hello", 5);
  close(q[1]);
  watch("pipe 5 bytes, writer gone", q[0]);
  take("pipe read 2", q[0], 2);
  watch("pipe 3 bytes left", q[0]);
  take("pipe read rest", q[0], 16);
  watch("pipe drained to EOF", q[0]);
  take("pipe read at EOF", q[0], 16);
  watch("pipe after the EOF read", q[0]);
  close(q[0]);

  printf("mkfifo f1: %d\n", mkfifo("/tmp/r47p/f1", 0644));
  int rd = open("/tmp/r47p/f1", O_RDONLY | O_NONBLOCK);
  int wr = open("/tmp/r47p/f1", O_WRONLY | O_NONBLOCK);
  printf("fifo f1 open: reader=%d writer=%d\n", rd >= 0, wr >= 0);
  watch("fifo empty, writer open", rd);
  close(wr);
  watch("fifo empty, writer gone", rd);
  take("fifo read at EOF", rd, 16);
  close(rd);

  printf("mkfifo f2: %d\n", mkfifo("/tmp/r47p/f2", 0644));
  rd = open("/tmp/r47p/f2", O_RDONLY | O_NONBLOCK);
  wr = open("/tmp/r47p/f2", O_WRONLY | O_NONBLOCK);
  printf("fifo f2 open: reader=%d writer=%d\n", rd >= 0, wr >= 0);
  write(wr, "abc", 3);
  watch("fifo 3 bytes, writer open", rd);
  close(wr);
  watch("fifo 3 bytes, writer gone", rd);
  take("fifo read", rd, 16);
  watch("fifo drained to EOF", rd);
  take("fifo read at EOF", rd, 16);
  close(rd);

  if (pipe(q)) return 3;
  pid_t c = fork();
  if (c < 0) { printf("fork: %s\n", strerror(errno)); return 4; }
  if (c == 0) {
    close(q[0]);
    writer(q[1]);
  }
  close(q[1]);
  drain("fork pipe", q[0], c);
  close(q[0]);

  printf("mkfifo f3: %d\n", mkfifo("/tmp/r47p/f3", 0644));
  rd = open("/tmp/r47p/f3", O_RDONLY | O_NONBLOCK);
  int s[2];
  if (pipe(s)) return 5;
  c = fork();
  if (c < 0) { printf("fork: %s\n", strerror(errno)); return 6; }
  if (c == 0) {
    close(rd);
    close(s[0]);
    int w = open("/tmp/r47p/f3", O_WRONLY);
    if (w < 0) _exit(4);
    write(s[1], "w", 1);
    close(s[1]);
    writer(w);
  }
  close(s[1]);
  char ready = 0;
  ssize_t sr = read(s[0], &ready, 1);
  close(s[0]);
  printf("fork fifo writer open: %d\n", sr == 1 && ready == 'w');
  int fl = fcntl(rd, F_GETFL);
  fcntl(rd, F_SETFL, fl & ~O_NONBLOCK);
  drain("fork fifo", rd, c);
  close(rd);
  printf("r47poll done\n");
  return 0;
}
