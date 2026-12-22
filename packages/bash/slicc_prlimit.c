#include <errno.h>
#include <stdint.h>
#include <sys/resource.h>
#include <sys/types.h>

__attribute__((import_module("env"), import_name("__syscall_prlimit64")))
int slicc_prlimit_import(int pid, int resource, intptr_t new_limit, intptr_t old_limit);

int __real___syscall_prlimit64(int pid, int resource, intptr_t new_limit, intptr_t old_limit);

int __wrap___syscall_prlimit64(int pid, int resource, intptr_t new_limit, intptr_t old_limit) {
  int r = slicc_prlimit_import(pid, resource, new_limit, old_limit);
  if (r == -ENOSYS) return __real___syscall_prlimit64(pid, resource, new_limit, old_limit);
  return r;
}

int __wrap_prlimit(pid_t pid, int resource, const struct rlimit *new_limit, struct rlimit *old_limit) {
  int r = __wrap___syscall_prlimit64(pid, resource, (intptr_t)new_limit, (intptr_t)old_limit);
  if (r < 0) {
    errno = -r;
    return -1;
  }
  return 0;
}
