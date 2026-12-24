#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <poll.h>
#include <stdlib.h>
#include <sys/select.h>
#include <sys/time.h>
#include <time.h>

static long long now_ms(void) {
  struct timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);
  return t.tv_sec * 1000LL + t.tv_nsec / 1000000;
}

static int matches(const struct pollfd *p, fd_set *rfds, fd_set *wfds, fd_set *efds) {
  int count = 0;
  if (p->events & POLLIN && p->revents & (POLLIN | POLLHUP | POLLERR)) {
    if (rfds) FD_SET(p->fd, rfds);
    count++;
  }
  if (p->events & POLLOUT && p->revents & (POLLOUT | POLLERR)) {
    if (wfds) FD_SET(p->fd, wfds);
    count++;
  }
  if (p->events & POLLPRI && p->revents & POLLPRI) {
    if (efds) FD_SET(p->fd, efds);
    count++;
  }
  return count;
}

static int wait_for_match(struct pollfd *fds, int count, int timeout) {
  const long long end = timeout > 0 ? now_ms() + timeout : 0;
  for (;;) {
    const int ready = poll(fds, count, timeout);
    if (ready <= 0) return ready;
    int matched = 0;
    for (int i = 0; i < count; i++) {
      if (!fds[i].revents) continue;
      if (fcntl(fds[i].fd, F_GETFD) < 0) {
        errno = EBADF;
        return -1;
      }
      if (matches(&fds[i], NULL, NULL, NULL)) matched = 1;
      else fds[i].fd = -1;
    }
    if (matched) return 1;
    if (timeout > 0) {
      const long long left = end - now_ms();
      timeout = left > 0 ? (int)left : 0;
    }
  }
}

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
  int ready = wait_for_match(fds, count, timeout);
  if (ready >= 0) {
    if (rfds) FD_ZERO(rfds);
    if (wfds) FD_ZERO(wfds);
    if (efds) FD_ZERO(efds);
    const int matched = ready;
    ready = 0;
    for (int i = 0; matched && i < count; i++) {
      if (fds[i].fd >= 0) ready += matches(&fds[i], rfds, wfds, efds);
    }
  }
  const int err = errno;
  free(fds);
  errno = err;
  return ready;
}
