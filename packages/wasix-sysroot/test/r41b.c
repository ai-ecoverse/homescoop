#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

static const char *en(int e) {
  switch (e) {
    case ENOENT: return "ENOENT";
    case ENOTDIR: return "ENOTDIR";
    case EBADF: return "EBADF";
    case EACCES: return "EACCES";
    case EEXIST: return "EEXIST";
    case ENAMETOOLONG: return "ENAMETOOLONG";
    default: return strerror(e);
  }
}

static const char *tag;

static void rc(const char *what, int r) {
  if (r < 0) printf("%s: %s: %s\n", tag, what, en(errno));
  else printf("%s: %s: 0\n", tag, what);
}

static void opened(const char *what, const char *path) {
  int fd = open(path, O_RDONLY);
  if (fd < 0) { printf("%s: %s: %s\n", tag, what, en(errno)); return; }
  char b[16] = "";
  ssize_t k = read(fd, b, sizeof b - 1);
  if (k > 0) b[k] = 0;
  close(fd);
  printf("%s: %s: 0 %s\n", tag, what, b);
}

static void cwd(const char *what) {
  char b[PATH_MAX];
  if (getcwd(b, sizeof b)) printf("%s: %s: %s\n", tag, what, b);
  else printf("%s: %s: %s\n", tag, what, en(errno));
}

static void links(const char *what, const char *path) {
  struct stat st;
  if (stat(path, &st)) printf("%s: %s: %s\n", tag, what, en(errno));
  else printf("%s: %s: %lu\n", tag, what, (unsigned long)st.st_nlink);
}

static void target(const char *what, const char *path) {
  char b[64];
  ssize_t k = readlink(path, b, sizeof b - 1);
  if (k < 0) { printf("%s: %s: %s\n", tag, what, en(errno)); return; }
  b[k] = 0;
  printf("%s: %s: %s\n", tag, what, b);
}

static void make(const char *path, const char *text) {
  int fd = open(path, O_WRONLY | O_CREAT | O_TRUNC, 0644);
  if (fd >= 0) { write(fd, text, strlen(text)); close(fd); }
}

static void rows(const char *t) {
  struct stat st;
  static char longp[1400];
  tag = t;
  opened("open lnk/f", "lnk/f");
  rc("stat lnk/f", stat("lnk/f", &st));
  rc("chdir lnk", chdir("lnk"));
  cwd("getcwd in lnk");
  opened("open ../x from lnk", "../x");
  opened("open f from lnk", "f");
  rc("chdir .. from lnk", chdir(".."));
  cwd("getcwd back");
  strcpy(longp, "real/");
  for (int i = 0; i < 200; i++) strcat(longp, "in/../");
  strcat(longp, "f");
  char w[64];
  snprintf(w, sizeof w, "open a %zu-byte in/.. path", strlen(longp));
  opened(w, longp);
  snprintf(w, sizeof w, "stat a %zu-byte in/.. path", strlen(longp));
  rc(w, stat(longp, &st));
  rc("rename real/f real/g", rename("real/f", "real/g"));
  opened("open real/g", "real/g");
  rc("rename real/g real/f", rename("real/g", "real/f"));
  rc("link t/f t/hl", link("t/f", "t/hl"));
  links("nlink t/hl", "t/hl");
  opened("open t/hl", "t/hl");
  rc("unlink t/hl", unlink("t/hl"));
  links("nlink t/f", "t/f");
  rc("chdir t", chdir("t"));
  rc("link f hl2 in t", link("f", "hl2"));
  links("nlink hl2 in t", "hl2");
  rc("unlink hl2 in t", unlink("hl2"));
  rc("chdir .. from t", chdir(".."));
  rc("symlink real/f sl", symlink("real/f", "sl"));
  target("readlink sl", "sl");
  opened("open sl", "sl");
  rc("unlink sl", unlink("sl"));
  rc("symlink ../x real/up", symlink("../x", "real/up"));
  target("readlink real/up", "real/up");
  opened("open real/up", "real/up");
  rc("unlink real/up", unlink("real/up"));
  rc("stat sl after unlink", lstat("sl", &st));
}

int main(void) {
  setvbuf(stdout, NULL, _IONBF, 0);
  mkdir("/tmp/r41b", 0755);
  mkdir("/tmp/r41b/real", 0755);
  mkdir("/tmp/r41b/real/in", 0755);
  make("/tmp/r41b/real/f", "abc");
  make("/tmp/r41b/x", "top");
  make("/tmp/r41b/t/f", "tmp");
  unlink("/tmp/r41b/lnk");
  printf("setup: symlink real lnk: %d\n", symlink("real", "/tmp/r41b/lnk"));
  printf("setup: chdir /tmp/r41b: %d\n", chdir("/tmp/r41b"));
  rows("fd 3 cwd");
  int fd = open("/tmp/r41b/x", O_RDONLY);
  printf("dup2 file 3: %d\n", dup2(fd, 3));
  close(fd);
  rows("dup2");
  printf("close 3: %d\n", close(3));
  rows("closed");
  printf("r41b done\n");
  return 0;
}
