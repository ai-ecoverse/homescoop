#include <dirent.h>
#include <errno.h>
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>

static socklen_t address(struct sockaddr_un *un, const char *name, size_t len) {
  memset(un, 0xff, sizeof *un);
  un->sun_family = AF_UNIX;
  memcpy(un->sun_path, name, len);
  return (socklen_t)(offsetof(struct sockaddr_un, sun_path) + len);
}

static void show(const char *what, const struct sockaddr_un *un, socklen_t len) {
  printf("%s %d ", what, (int)len - (int)offsetof(struct sockaddr_un, sun_path));
  for (int i = 0; i < (int)len - (int)offsetof(struct sockaddr_un, sun_path) && i < 108; i++) printf("%02x", (unsigned char)un->sun_path[i]);
  printf("\n");
}

static int fail(const char *what) {
  printf("%s: %s\n", what, errno == EINVAL ? "EINVAL" : errno == ECONNREFUSED ? "ECONNREFUSED" : errno == EADDRINUSE ? "EADDRINUSE" : errno == EILSEQ ? "EILSEQ" : errno == EPROTONOSUPPORT ? "EPROTONOSUPPORT" : errno == ENOENT ? "ENOENT" : strerror(errno));
  return 1;
}

static size_t unhex(const char *hex, char *out) {
  size_t n = strlen(hex) / 2;
  for (size_t i = 0; i < n; i++) {
    char two[3] = {hex[2 * i], hex[2 * i + 1], 0};
    out[i] = (char)strtoul(two, 0, 16);
  }
  return n;
}

int main(int argc, char **argv) {
  if (argc < 3) return 64;
  char name[256] = {0};
  size_t n = unhex(argv[2], name);
  char raw[320];
  struct sockaddr_un *un = (struct sockaddr_un *)raw;
  socklen_t len = address(un, name, n < 108 ? n : 108);
  len = (socklen_t)(offsetof(struct sockaddr_un, sun_path) + n);
  if (strcmp(argv[1], "dgram") == 0) return socket(AF_UNIX, SOCK_DGRAM, 0) < 0 ? fail("socket") : 0;
  int s = socket(AF_UNIX, SOCK_STREAM, 0);
  if (s < 0) return fail("socket");
  if (strcmp(argv[1], "connect") == 0) return connect(s, (struct sockaddr *)raw, len) < 0 ? fail("connect") : 0;
  if (bind(s, (struct sockaddr *)raw, len) < 0) return fail("bind");
  struct sockaddr_un got;
  socklen_t size = sizeof got;
  if (getsockname(s, (struct sockaddr *)&got, &size) < 0) return fail("getsockname");
  show("getsockname", &got, size);
  size = 5;
  memset(&got, 0xee, sizeof got);
  if (getsockname(s, (struct sockaddr *)&got, &size) < 0) return fail("getsockname");
  printf("short %d %d\n", (int)size - (int)offsetof(struct sockaddr_un, sun_path), (unsigned char)got.sun_path[3] == 0xee);
  if (listen(s, 5) < 0) return fail("listen");
  int again = socket(AF_UNIX, SOCK_STREAM, 0);
  if (bind(again, (struct sockaddr *)raw, len) == 0) return 65;
  fail("again");
  int c = socket(AF_UNIX, SOCK_STREAM, 0);
  char mine[] = "\0client\0";
  struct sockaddr_un from;
  socklen_t fromlen = address(&from, mine, 8);
  if (bind(c, (struct sockaddr *)&from, fromlen) < 0) return fail("bind client");
  if (connect(c, (struct sockaddr *)raw, len) < 0) return fail("connect");
  size = sizeof got;
  if (getpeername(c, (struct sockaddr *)&got, &size) < 0) return fail("getpeername");
  show("getpeername", &got, size);
  size = sizeof got;
  int a = accept(s, (struct sockaddr *)&got, &size);
  if (a < 0) return fail("accept");
  show("accept", &got, size);
  char buf[16] = {0};
  if (write(c, "hello", 5) != 5 || recv(a, buf, sizeof buf, 0) != 5) return fail("data");
  printf("%s\n", buf);
  size = sizeof got;
  if (write(a, "back", 4) != 4 || recvfrom(c, buf, sizeof buf, 0, (struct sockaddr *)&got, &size) != 4) return fail("data");
  show("recvfrom", &got, size);
  close(a);
  close(c);
  close(s);
  s = socket(AF_UNIX, SOCK_STREAM, 0);
  if (connect(s, (struct sockaddr *)raw, len) == 0) return 66;
  fail("closed");
  DIR *d = opendir(".");
  for (struct dirent *e; (e = readdir(d));)
    if (strcmp(e->d_name, ".") && strcmp(e->d_name, "..")) printf("file %s\n", e->d_name);
  closedir(d);
  return 0;
}
