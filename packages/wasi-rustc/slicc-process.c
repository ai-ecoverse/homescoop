#include <fcntl.h>
#include <stdbool.h>
#include <stdint.h>
#include <string.h>
#include <wasi/libc-find-relpath.h>

#define IMPORT(module, name) __attribute__((import_module(module), import_name(name)))

IMPORT("wasix_32v1", "fd_pipe") uint32_t host_fd_pipe(uint32_t *read, uint32_t *write);
IMPORT("wasix_32v1", "proc_spawn3") uint32_t host_proc_spawn(const uint8_t *name, uint32_t name_len, const uint8_t *const *argv, uint32_t argc, const uint8_t *const *envp, uint32_t envc, const void *ops, uint32_t op_count, uint32_t signals, uint32_t signal_count, uint32_t search, const uint8_t *path, uint32_t path_len, uint32_t *pid);
IMPORT("wasix_32v1", "proc_join") uint32_t host_proc_join(void *pid, uint32_t flags, void *status);
IMPORT("wasix_32v1", "proc_signal") uint32_t host_proc_signal(uint32_t pid, uint32_t signal);
IMPORT("slicc_fs", "path_mode") uint32_t host_path_mode(int32_t dirfd, const char *path, uint32_t path_len, uint32_t flags, uint32_t *mode);
IMPORT("slicc_fs", "fd_mode") uint32_t host_fd_mode(int32_t fd, uint32_t *mode);

enum { JOIN_NON_BLOCKING = 1, SIGNAL_KILL = 9 };

uint32_t __slicc_fd_pipe(uint32_t *read, uint32_t *write) {
  return host_fd_pipe(read, write);
}

uint32_t __slicc_proc_spawn(const uint8_t *name, uint32_t name_len, const uint8_t *const *argv, uint32_t argc, const uint8_t *const *envp, uint32_t envc, const void *ops, uint32_t op_count, const uint8_t *path, uint32_t path_len, uint32_t *pid) {
  return host_proc_spawn(name, name_len, argv, argc, envp, envc, ops, op_count, 0, 0, path_len > 0, path, path_len, pid);
}

uint32_t __slicc_proc_join(uint32_t pid, bool block, uint8_t *status) {
  struct { uint8_t some; uint32_t pid; } child = { 1, pid };
  return host_proc_join(&child, block ? 0 : JOIN_NON_BLOCKING, status);
}

uint32_t __slicc_proc_kill(uint32_t pid) {
  return host_proc_signal(pid, SIGNAL_KILL);
}

uint32_t __slicc_path_mode(const char *path, bool follow) {
  uint32_t mode = 0;
  const char *prefix;
  char buffer[4096];
  char *relative = buffer;
  int dirfd = __wasilibc_find_relpath(path, &prefix, &relative, sizeof buffer);
  if (dirfd < 0)
    return 0;
  return host_path_mode(dirfd, relative, strlen(relative), follow ? 0 : AT_SYMLINK_NOFOLLOW, &mode) == 0 ? mode : 0;
}

uint32_t __slicc_fd_mode(int32_t fd) {
  uint32_t mode = 0;
  return host_fd_mode(fd, &mode) == 0 ? mode : 0;
}
