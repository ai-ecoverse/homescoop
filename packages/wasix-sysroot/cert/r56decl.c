#include <sys/socket.h>

#ifdef __cplusplus
extern "C" {
#endif
extern int shutdown(int, int);
int shutdown(int fd, int how);
#ifdef R56_GNULIB
extern __typeof__(shutdown) shutdown __attribute__((__diagnose_if__(1, "shutdown is unportable", "warning")));
#endif
int r56_decl(int fd);
int r56_decl(int fd) {
  int (*call)(int, int) = &shutdown;
  return shutdown(fd, SHUT_WR) + call(fd, SHUT_RD);
}
#ifdef __cplusplus
}
#endif
