#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

static void show(const char *op, int failed, const char *text) {
  if (failed) printf("%s: error %d\n", op, errno);
  else printf("%s: %s\n", op, text);
}

static int slurp(int fd, char *buf, size_t size) {
  if (fd < 0) return -1;
  ssize_t n = read(fd, buf, size - 1);
  int err = errno;
  close(fd);
  errno = err;
  if (n < 0) return -1;
  buf[n] = 0;
  buf[strcspn(buf, "\n")] = 0;
  return 0;
}

int main(int argc, char **argv) {
  static char buf[4096];
  for (int i = 1; i < argc; i++) {
    const char *op = argv[i], *path = strchr(op, ':');
    size_t len = path ? (size_t)(path - op) : strlen(op);
    path = path ? path + 1 : "";
    struct stat st;
#define OP(name) (len == sizeof name - 1 && !strncmp(op, name, len))
    if (OP("read")) show(op, slurp(open(path, O_RDONLY), buf, sizeof buf), buf);
    else if (OP("openat")) show(op, slurp(openat(AT_FDCWD, path, O_RDONLY), buf, sizeof buf), buf);
    else if (OP("stat")) show(op, stat(path, &st), S_ISDIR(st.st_mode) ? "dir" : "file");
    else if (OP("lstat")) show(op, lstat(path, &st), S_ISLNK(st.st_mode) ? "link" : S_ISDIR(st.st_mode) ? "dir" : "file");
    else if (OP("access")) show(op, access(path, R_OK), "ok");
    else if (OP("chdir")) show(op, chdir(path), "ok");
    else if (OP("cwd")) show(op, !getcwd(buf, sizeof buf), buf);
    else if (OP("mkdir")) show(op, mkdir(path, 0755), "ok");
    else if (OP("unlink")) show(op, unlink(path), "ok");
    else if (OP("write")) {
      int fd = open(path, O_WRONLY | O_CREAT | O_TRUNC, 0644);
      show(op, fd < 0 || write(fd, "NEW\n", 4) != 4, "ok");
      if (fd >= 0) close(fd);
    } else if (OP("rename")) {
      char *to = strchr(path, ',');
      if (!to) return 2;
      *to++ = 0;
      int failed = rename(path, to);
      to[-1] = ',';
      show(op, failed, "ok");
    } else if (OP("ls")) {
      DIR *d = opendir(path);
      int n = 0;
      while (d && readdir(d)) n++;
      snprintf(buf, sizeof buf, "%d entries", n);
      show(op, !d, buf);
      if (d) closedir(d);
    } else return 2;
  }
  return 0;
}
