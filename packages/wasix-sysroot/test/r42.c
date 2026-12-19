#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/utsname.h>
#include <time.h>
#include <unistd.h>

static void put(const char *text, size_t n) {
  int fd = open("/etc/hostname", O_WRONLY | O_CREAT | O_TRUNC, 0644);
  if (fd < 0) { printf("write /etc/hostname: %s\n", strerror(errno)); return; }
  if (n && write(fd, text, n) != (ssize_t)n) printf("write /etc/hostname: short\n");
  close(fd);
}

static void show(const char *what) {
  char h[256];
  struct utsname u;
  memset(h, 'x', sizeof h);
  errno = 4321;
  int r = gethostname(h, sizeof h);
  int e = errno;
  int ur = uname(&u);
  printf("%s: %d %s uname=%s%s\n", what, r, h, ur == 0 && !strcmp(u.nodename, h) ? "same" : u.nodename, e == 4321 ? "" : " errno-changed");
}

static void once(const char *what) {
  char h[256];
  errno = 4321;
  int r = gethostname(h, sizeof h);
  printf("%s: %d %s%s\n", what, r, h, errno == 4321 ? "" : " errno-changed");
}

static void line(const char *what, const char *text) {
  put(text, strlen(text));
  show(what);
}

static int shapes(void) {
  struct stat st;
  setenv("HOSTNAME", "r42-env", 1);
  int gone = unlink("/etc/hostname") == 0 || errno == ENOENT;
  printf("shapes: /etc/hostname %s\n", gone ? "removable" : "kept");
  if (gone) {
    int dir = mkdir("/etc/hostname", 0755);
    printf("shapes: mkdir /etc/hostname: %s\n", dir ? strerror(errno) : "0");
    show("directory");
    rmdir("/etc/hostname");
    int fd = open("/tmp/r42-target", O_WRONLY | O_CREAT | O_TRUNC, 0644);
    if (fd >= 0) { write(fd, "r42-link\n", 9); close(fd); }
    printf("shapes: symlink to a file: %d\n", symlink("/tmp/r42-target", "/etc/hostname"));
    show("symlink to a file");
    unlink("/etc/hostname");
    printf("shapes: symlink to /dev/zero: %d\n", symlink("/dev/zero", "/etc/hostname"));
    show("symlink to /dev/zero");
    unlink("/etc/hostname");
    unlink("/tmp/r42-target");
  }
  put("r42\0nul\n", 8);
  show("NUL inside the line");
  put("r42-secret\n", 11);
  printf("shapes: chmod 0600: %d\n", chmod("/etc/hostname", 0600));
  printf("shapes: mode %o\n", stat("/etc/hostname", &st) == 0 ? (unsigned)(st.st_mode & 0777) : 0u);
  show("root-only file, as root");
  return 0;
}

static int cone(void) {
  setenv("HOSTNAME", "r42-env", 1);
  int fd = open("/etc/hostname", O_RDONLY);
  printf("cone: read /etc/hostname: %s\n", fd >= 0 ? "opened" : strerror(errno));
  if (fd >= 0) close(fd);
  show("root-only file, as cone");
  fd = open("/etc/hostname", O_WRONLY | O_TRUNC);
  printf("cone: write /etc/hostname: %s\n", fd >= 0 ? "opened" : strerror(errno));
  if (fd >= 0) close(fd);
  return 0;
}

static int loop(void) {
  char first[256], h[256];
  struct timespec a, b;
  unlink("/etc/hostname");
  gethostname(first, sizeof first);
  int same = 0;
  clock_gettime(CLOCK_MONOTONIC, &a);
  for (int i = 0; i < 2000; i++) {
    gethostname(h, sizeof h);
    same += !strcmp(h, first);
  }
  clock_gettime(CLOCK_MONOTONIC, &b);
  long ms = (b.tv_sec - a.tv_sec) * 1000 + (b.tv_nsec - a.tv_nsec) / 1000000;
  printf("loop: 2000 calls, %d the same (%s)\n", same, first);
  printf("loop ms: %ld\n", ms);
  return 0;
}

int main(int argc, char **argv) {
  if (argc > 1 && !strcmp(argv[1], "shapes")) return shapes();
  if (argc > 1 && !strcmp(argv[1], "cone")) return cone();
  if (argc > 1 && !strcmp(argv[1], "loop")) return loop();
  struct stat st;
  const char *env = getenv("HOSTNAME");
  char kernel[64];
  snprintf(kernel, sizeof kernel, "%s", env ? env : "");
  printf("start: HOSTNAME %s, /etc/hostname %s\n", env ? "set" : "unset", stat("/etc/hostname", &st) == 0 ? "present" : "absent");
  unsetenv("HOSTNAME");
  show("kernel file, no HOSTNAME");
  setenv("HOSTNAME", kernel, 1);
  mkdir("/etc", 0755);
  line("file", "  r42-file \t\r\nsecond\n");
  line("file without newline", "r42-nonl");
  line("file 64 chars", "abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyzabcdefghijkl\n");
  setenv("HOSTNAME", "r42-env", 1);
  line("empty file", "");
  line("blank line", "  \t\nr42-second\n");
  line("comment line", "#c\nr42-after\n");
  line("comment only", "#only\n");
  line("comment, no newline", "#only");
  line("indented comment and blank lines", "\n  # x\n\t\n\nr42-third\n#tail\n");
  line("comment then a bad line", "#c\nr42 x\nr42-later\n");
  char note[700];
  memset(note, 'c', sizeof note);
  note[0] = '#';
  memcpy(note + sizeof note - 10, "\nr42-long\n", 10);
  put(note, sizeof note);
  show("700-byte file, comment first");
  char full[1024];
  memset(full, 'c', sizeof full);
  full[0] = '#';
  full[1015] = '\n';
  memcpy(full + 1016, "r42-full", 8);
  put(full, sizeof full);
  show("1024-byte file, last line without newline");
  char over[1100];
  memset(over, 'c', sizeof over);
  over[0] = '#';
  memcpy(over + sizeof over - 10, "\nr42-over\n", 10);
  put(over, sizeof over);
  show("1090-byte comment, then a name");
  line("file 65 chars", "abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyzabcdefghijklm\n");
  char big[400];
  memset(big, 'a', sizeof big - 1);
  big[sizeof big - 1] = 0;
  line("file 399 chars, no newline", big);
  line("file with a slash", "r42/x\n");
  line("file with a space inside", "r42 x\n");
  unlink("/etc/hostname");
  int made = mkfifo("/etc/hostname", 0644);
  printf("mkfifo /etc/hostname: %d\n", made);
  if (made == 0) {
    once("fifo, no writer");
    int w = open("/etc/hostname", O_RDWR | O_NONBLOCK);
    printf("fifo writer: %d\n", w >= 0 && write(w, "r42-part", 8) == 8);
    once("fifo, a prefix then EAGAIN");
    if (w >= 0) write(w, "#c\n", 3);
    once("fifo, a comment then EAGAIN");
    if (w >= 0) write(w, "r42-pipe\n", 9);
    once("fifo, a whole line");
    if (w >= 0) write(w, "#c\n\nr42-pipe2\n", 14);
    once("fifo, a comment then a line");
    if (w >= 0) close(w);
  }
  printf("unlink /etc/hostname: %d\n", unlink("/etc/hostname"));
  printf("after unlink: /etc/hostname %s\n", stat("/etc/hostname", &st) == 0 ? "present" : "absent");
  show("no file");
  setenv("HOSTNAME", "", 1);
  show("no file, empty HOSTNAME");
  unsetenv("HOSTNAME");
  show("no file, no HOSTNAME");
  put("", 0);
  show("empty file, no HOSTNAME");
  unlink("/etc/hostname");
  char small[4];
  setenv("HOSTNAME", "r42-env", 1);
  printf("gethostname 4 bytes: %d %s\n", gethostname(small, sizeof small), small);
  printf("r42 done\n");
  return 0;
}
