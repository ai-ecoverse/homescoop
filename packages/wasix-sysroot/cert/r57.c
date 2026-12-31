#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>

static FILE *out;

static const char *why(int e) {
  return e == 0 ? "0" : e == EBADF ? "EBADF" : e == ENODEV ? "ENODEV" : e == ENOTTY ? "ENOTTY" : e == ERANGE ? "ERANGE" : strerror(e);
}

static void row(const char *what, int fd) {
  char name[64] = "";
  int e = ttyname_r(fd, name, sizeof name);
  errno = 0;
  const char *s = ttyname(fd);
  int same = e ? !s && errno == e : s && !strcmp(s, name);
  fprintf(out, "%s: %s%s\n", what, e ? why(e) : name, same ? "" : ", ttyname differs");
}

static void fits(const char *what, size_t size) {
  char name[64];
  memset(name, '#', sizeof name);
  int e = ttyname_r(0, name, size);
  int kept = 1;
  for (size_t i = size; i < sizeof name; i++) kept &= name[i] == '#';
  fprintf(out, "%s: %s%s\n", what, e ? why(e) : memchr(name, 0, size) ? name : "no end", kept ? "" : ", written past the end");
}

int main(int argc, char **argv) {
  out = argc > 1 ? fopen(argv[1], "w") : stdout;
  if (!out) return 2;
  int p[2], file = open("r57-file", O_CREAT | O_RDWR, 0600);
  if (file < 0 || pipe(p)) return 3;
  row("0", 0);
  row("1", 1);
  row("2", 2);
  row("dup(0)", dup(0));
  row("0 as 123", fcntl(0, F_DUPFD, 123));
  row("/dev/tty", open("/dev/tty", O_RDWR | O_NOCTTY));
  row("pipe, read end", p[0]);
  row("pipe, write end", p[1]);
  row("file", file);
  row("/dev/null", open("/dev/null", O_RDWR));
  close(file);
  row("closed descriptor", file);
  row("-1", -1);
  char name[64] = "";
  if (!ttyname_r(0, name, sizeof name)) {
    row("opened by its name", open(name, O_RDWR | O_NOCTTY));
    size_t length = strlen(name);
    fits("exact size", length + 1);
    fits("one byte less", length);
    fits("one byte", 1);
    fits("no room", 0);
  }
  fprintf(out, "r57 done\n");
  return fclose(out) ? 4 : 0;
}
