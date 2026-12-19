#define _GNU_SOURCE
#include <dirent.h>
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
    case ERANGE: return "ERANGE";
    case EINVAL: return "EINVAL";
    default: return strerror(e);
  }
}

static void rc(const char *what, int r) {
  if (r < 0) printf("%s: %s\n", what, en(errno));
  else printf("%s: 0\n", what);
}

static void cwd(const char *what) {
  char b[PATH_MAX];
  if (getcwd(b, sizeof b)) printf("%s: %s\n", what, b);
  else printf("%s: %s\n", what, en(errno));
}

static void opened(const char *what, int fd) {
  if (fd < 0) { printf("%s: %s\n", what, en(errno)); return; }
  char b[16] = "";
  ssize_t k = read(fd, b, sizeof b - 1);
  if (k > 0) b[k] = 0;
  close(fd);
  printf("%s: 0 %s\n", what, b);
}

static void sized(const char *what, size_t size) {
  char b[16];
  memset(b, 'x', sizeof b);
  b[sizeof b - 1] = 0;
  errno = 0;
  char *r = getcwd(b, size);
  if (!r) printf("%s: %s\n", what, en(errno));
  else printf("%s: %s\n", what, b);
}

static void heap(const char *what, size_t size) {
  errno = 0;
  char *r = getcwd(NULL, size);
  if (!r) { printf("%s: %s\n", what, en(errno)); return; }
  printf("%s: %s %zu\n", what, r, strlen(r));
  free(r);
}

static void make(const char *path, const char *text) {
  int fd = open(path, O_WRONLY | O_CREAT | O_TRUNC, 0644);
  if (fd >= 0) { write(fd, text, strlen(text)); close(fd); }
}

static void rows(const char *tag) {
  char w[96];
  struct stat st;
  snprintf(w, sizeof w, "%s: open real/f", tag);
  opened(w, open("real/f", O_RDONLY));
  snprintf(w, sizeof w, "%s: open ./real/f", tag);
  opened(w, open("./real/f", O_RDONLY));
  snprintf(w, sizeof w, "%s: openat AT_FDCWD real/f", tag);
  opened(w, openat(AT_FDCWD, "real/f", O_RDONLY));
  snprintf(w, sizeof w, "%s: stat real/f", tag);
  rc(w, stat("real/f", &st));
  snprintf(w, sizeof w, "%s: fstatat AT_FDCWD real/f", tag);
  rc(w, fstatat(AT_FDCWD, "real/f", &st, 0));
  snprintf(w, sizeof w, "%s: access real/f", tag);
  rc(w, access("real/f", R_OK));
  snprintf(w, sizeof w, "%s: open /tmp/r43/real/f", tag);
  opened(w, open("/tmp/r43/real/f", O_RDONLY));
  snprintf(w, sizeof w, "%s: create real/g", tag);
  make("real/g", tag);
  opened(w, open("/tmp/r43/real/g", O_RDONLY));
  unlink("/tmp/r43/real/g");
  char *rp = realpath("real/f", NULL);
  printf("%s: realpath real/f: %s\n", tag, rp ? rp : en(errno));
  free(rp);
  snprintf(w, sizeof w, "%s: chdir real", tag);
  rc(w, chdir("real"));
  snprintf(w, sizeof w, "%s: getcwd", tag);
  cwd(w);
  snprintf(w, sizeof w, "%s: open f", tag);
  opened(w, open("f", O_RDONLY));
  snprintf(w, sizeof w, "%s: chdir ..", tag);
  rc(w, chdir(".."));
  snprintf(w, sizeof w, "%s: getcwd", tag);
  cwd(w);
  snprintf(w, sizeof w, "%s: open real/f again", tag);
  opened(w, open("real/f", O_RDONLY));
  snprintf(w, sizeof w, "%s: chdir missing", tag);
  rc(w, chdir("missing"));
  snprintf(w, sizeof w, "%s: chdir real/f", tag);
  rc(w, chdir("real/f"));
  snprintf(w, sizeof w, "%s: chdir /tmp/r43/missing", tag);
  rc(w, chdir("/tmp/r43/missing"));
  snprintf(w, sizeof w, "%s: getcwd after failed chdir", tag);
  cwd(w);
  snprintf(w, sizeof w, "%s: open real/f after failed chdir", tag);
  opened(w, open("real/f", O_RDONLY));
  snprintf(w, sizeof w, "%s: getcwd(NULL, 0)", tag);
  heap(w, 0);
  snprintf(w, sizeof w, "%s: getcwd(NULL, 9)", tag);
  heap(w, 9);
  snprintf(w, sizeof w, "%s: getcwd(NULL, 8)", tag);
  heap(w, 8);
  snprintf(w, sizeof w, "%s: getcwd 9 bytes", tag);
  sized(w, 9);
  snprintf(w, sizeof w, "%s: getcwd 8 bytes", tag);
  sized(w, 8);
  snprintf(w, sizeof w, "%s: getcwd 0 bytes", tag);
  sized(w, 0);
}

static int byname(const void *a, const void *b) { return strcmp(*(char *const *)a, *(char *const *)b); }

static void listing(const char *what, const char *path) {
  DIR *d = opendir(path);
  if (!d) { printf("%s: %s\n", what, en(errno)); return; }
  char *names[32];
  int n = 0;
  struct dirent *e;
  while ((e = readdir(d)) && n < 32) {
    if (!strcmp(e->d_name, ".") || !strcmp(e->d_name, "..")) continue;
    names[n++] = strdup(e->d_name);
  }
  closedir(d);
  qsort(names, n, sizeof *names, byname);
  printf("%s:", what);
  for (int i = 0; i < n; i++) { printf(" %s", names[i]); free(names[i]); }
  printf("\n");
}

static int closefrom_rows(void) {
  struct stat st;
  char b[PATH_MAX], p[600] = "", f[640], g[640], w[700];
  int three = close(3);
  for (int fd = 4; fd < 256; fd++) close(fd);
  printf("closefrom 3..255: close(3) %d\n", three);
  make("cf-a", "cf");
  rc("closefrom: rename cf-a cf-b", rename("cf-a", "cf-b"));
  opened("closefrom: open cf-b", open("cf-b", O_RDONLY));
  rc("closefrom: stat cf-a", stat("cf-a", &st));
  rc("closefrom: unlink cf-b", unlink("cf-b"));
  rc("closefrom: stat cf-b", stat("cf-b", &st));
  rc("closefrom: mkdir cf-d", mkdir("cf-d", 0755));
  listing("closefrom: opendir .", ".");
  rc("closefrom: rmdir cf-d", rmdir("cf-d"));
  int made = 0, levels = 9;
  for (int i = 0; i < levels; i++) {
    size_t l = strlen(p);
    snprintf(p + l, sizeof p - l, "%slong%d-%.44s", l ? "/" : "", i, "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx");
    if (mkdir(p, 0755) == 0) made++;
  }
  printf("closefrom: mkdir a %zu-byte relative path: %d of %d levels\n", strlen(p), made, levels);
  snprintf(f, sizeof f, "%s/f", p);
  snprintf(g, sizeof g, "%s/g", p);
  make(f, "long");
  rc("closefrom: rename long/f long/g", rename(f, g));
  opened("closefrom: open long/g", open(g, O_RDONLY));
  listing("closefrom: opendir long", p);
  snprintf(w, sizeof w, "/tmp/r43/%s", g);
  printf("closefrom: stat a %zu-byte absolute path: %s\n", strlen(w), stat(w, &st) ? en(errno) : "0");
  rc("closefrom: chdir long", chdir(p));
  snprintf(w, sizeof w, "/tmp/r43/%s", p);
  if (getcwd(b, sizeof b)) printf("closefrom: getcwd in long: %zu %s\n", strlen(b), strcmp(b, w) ? b : "= /tmp/r43/long");
  else printf("closefrom: getcwd in long: %s\n", en(errno));
  opened("closefrom: open g in long", open("g", O_RDONLY));
  listing("closefrom: opendir . in long", ".");
  rc("closefrom: rename g h in long", rename("g", "h"));
  rc("closefrom: unlink h in long", unlink("h"));
  rc("closefrom: mkdir sub in long", mkdir("sub", 0755));
  listing("closefrom: opendir . in long again", ".");
  rc("closefrom: rmdir sub in long", rmdir("sub"));
  rc("closefrom: chdir /tmp/r43", chdir("/tmp/r43"));
  cwd("closefrom: getcwd");
  int removed = 0;
  for (int i = levels; i > 0; i--) {
    if (rmdir(p) == 0) removed++;
    char *s = strrchr(p, '/');
    if (s) *s = 0;
  }
  printf("closefrom: rmdir the long path: %d of %d levels\n", removed, levels);
  opened("closefrom: open real/f", open("real/f", O_RDONLY));
  printf("r43 closefrom done\n");
  return 0;
}

int main(int argc, char **argv) {
  if (argc > 1 && !strcmp(argv[1], "closefrom")) return closefrom_rows();
  if (argc > 1) {
    int fd = open("/tmp/r43/other", O_RDONLY);
    rc("fresh: dup2 file 3", dup2(fd, 3));
    close(fd);
    rows("fresh");
    printf("r43 fresh done\n");
    return 0;
  }
  mkdir("/tmp/r43", 0755);
  mkdir("/tmp/r43/real", 0755);
  make("/tmp/r43/real/f", "abc");
  make("/tmp/r43/other", "xyz");
  rc("chdir /tmp/r43", chdir("/tmp/r43"));
  rows("fd 3 cwd");
  int fd = open("/tmp/r43/other", O_RDONLY);
  rc("dup2 file 3", dup2(fd, 3));
  close(fd);
  rows("dup2");
  char b[4] = "";
  printf("dup2: fd 3 reads: %s\n", pread(3, b, 3, 0) == 3 ? b : en(errno));
  rc("close 3", close(3));
  rows("closed");
  fd = open("/tmp/r43/other", O_RDONLY);
  printf("reopen: fd %d\n", fd);
  rows("reused");
  close(fd);
  printf("r43 done\n");
  return 0;
}
