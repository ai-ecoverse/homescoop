#include <errno.h>
#include <unistd.h>

int __syscall_pause(void);

int pause(void) {
  const int r = __syscall_pause();
  if (r >= 0) return r;
  errno = -r;
  return -1;
}
