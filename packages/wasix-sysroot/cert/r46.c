#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <unistd.h>

#define R46_PATH "/tmp/r46/bin:/usr/local/bin:/usr/bin:/bin"

static int row(const char *name, const char *cmd) {
  printf("%s: ", name);
  int status = system(cmd);
  if (status < 0) {
    printf("errno %d\n", errno);
    return 1;
  }
  if (!WIFEXITED(status)) {
    printf(" raw %d\n", status);
    return 1;
  }
  printf(" exit %d\n", WEXITSTATUS(status));
  return 0;
}

static int tool(void) {
  static const char script[] = "#!/bin/sh\nprintf '[found %s]' \"$#\"\n";
  if (mkdir("/tmp/r46", 0755) && errno != EEXIST) return 1;
  if (mkdir("/tmp/r46/bin", 0755) && errno != EEXIST) return 1;
  int fd = open("/tmp/r46/bin/r46-found", O_CREAT | O_WRONLY | O_TRUNC, 0755);
  if (fd < 0) return 1;
  int ok = write(fd, script, sizeof script - 1) == (ssize_t)(sizeof script - 1);
  if (close(fd) || !ok || chmod("/tmp/r46/bin/r46-found", 0755)) return 1;
  return 0;
}

int main(void) {
  setvbuf(stdout, NULL, _IONBF, 0);
  if (row("start", "printf '[%s]' \"$R46_START\"")) return 2;
  if (tool()) return 3;
  if (setenv("R46_VAR", "r46 spaced value", 1) || setenv("PATH", R46_PATH, 1) || unsetenv("R46_GONE")) return 4;
  if (row("var", "printf '[%s]' \"$R46_VAR\"") ||
      row("child", "/bin/sh -c 'printf \"[%s]\" \"$R46_VAR\"'; exit $?") ||
      row("path", "printf '[%s]' \"$PATH\"") ||
      row("bare", "r46-found one") ||
      row("gone", "printf '[%s]' \"${R46_GONE-unset}\"")) return 5;
  int status = system("exit 7");
  printf("status: %d %s\n", status, status == 7 << 8 ? "7<<8" : "other");
  printf("null: %d\n", system(NULL));
  clearenv();
  if (row("clear", "printf '[%s]' \"${R46_START-unset}\"")) return 6;
  return 0;
}
