#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <poll.h>
#include <stdlib.h>
#include <sys/select.h>
#include <sys/time.h>

int select(int n, fd_set *restrict rfds, fd_set *restrict wfds, fd_set *restrict efds, struct timeval *restrict tv) {
  int timeout = -1;
  if (n < 0 || n > FD_SETSIZE || (tv && (tv->tv_sec < 0 || tv->tv_usec < 0))) {
    errno = EINVAL;
    return -1;
  }
  if (tv) {
    long long ms = tv->tv_sec > INT_MAX / 1000 ? INT_MAX : tv->tv_sec * 1000LL + (tv->tv_usec + 999LL) / 1000;
    timeout = ms > INT_MAX ? INT_MAX : (int)ms;
  }
  struct pollfd *fds = n ? malloc(n * sizeof *fds) : NULL;
  if (n && !fds) {
    errno = ENOMEM;
    return -1;
  }
  int count = 0;
  for (int fd = 0; fd < n; fd++) {
    short events = (rfds && FD_ISSET(fd, rfds) ? POLLIN : 0) | (wfds && FD_ISSET(fd, wfds) ? POLLOUT : 0) | (efds && FD_ISSET(fd, efds) ? POLLPRI : 0);
    if (events) fds[count++] = (struct pollfd){.fd = fd, .events = events};
  }
  int ready = poll(fds, count, timeout);
  for (int i = 0; ready > 0 && i < count; i++) {
    if (fds[i].revents && fcntl(fds[i].fd, F_GETFD) < 0) {
      errno = EBADF;
      ready = -1;
    }
  }
  if (ready >= 0) {
    ready = 0;
    if (rfds) FD_ZERO(rfds);
    if (wfds) FD_ZERO(wfds);
    if (efds) FD_ZERO(efds);
    for (int i = 0; i < count; i++) {
      const short want = fds[i].events, got = fds[i].revents;
      if (want & POLLIN && got & (POLLIN | POLLHUP | POLLERR)) FD_SET(fds[i].fd, rfds), ready++;
      if (want & POLLOUT && got & (POLLOUT | POLLERR)) FD_SET(fds[i].fd, wfds), ready++;
      if (want & POLLPRI && got & POLLPRI) FD_SET(fds[i].fd, efds), ready++;
    }
  }
  const int err = errno;
  free(fds);
  errno = err;
  return ready;
}
