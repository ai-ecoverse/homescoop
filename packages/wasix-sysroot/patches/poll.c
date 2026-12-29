#define _GNU_SOURCE
#include <errno.h>
#include <poll.h>
#include <signal.h>
#include <stdint.h>
#include <string.h>
#include <time.h>
#include <wasi/api.h>

__wasi_errno_t __slicc_poll_look(const __wasi_subscription_t *in, __wasi_event_t *out, __wasi_size_t n, __wasi_size_t *nevents);
__wasi_errno_t __slicc_poll_wait(const sigset_t *mask, const __wasi_subscription_t *in, __wasi_event_t *out, __wasi_size_t n, __wasi_size_t *nevents);
__wasi_errno_t __slicc_poll_masked(const sigset_t *mask, const __wasi_subscription_t *in, __wasi_event_t *out, __wasi_size_t n, __wasi_size_t *nevents);

extern _Thread_local unsigned __slicc_signals_run;

#define WATCH ((uintptr_t)1)
#define RECHECK_NS ((__wasi_timestamp_t)50000000)

static __wasi_timestamp_t now_ns(void)
{
	__wasi_timestamp_t t = 0;
	if (__wasi_clock_time_get(__WASI_CLOCKID_MONOTONIC, 1, &t)) t = 0;
	return t;
}

__attribute__((import_module("slicc_fs"), import_name("fd_mode")))
int __slicc_fs_fd_mode_poll(int fd, int *mode);

/* A pipe or FIFO: slicc_fs's fd_mode says S_IFIFO (Linux numbering). */
static int is_fifo(int fd)
{
	int mode = 0;
	return __slicc_fs_fd_mode_poll(fd, &mode) == 0 && (mode & 0170000) == 0010000;
}

enum { ASKED = 1, CLOSED = 2, READS = 4, SOCKET = 8, REGULAR = 16 };

static int ask(const struct pollfd *fds, nfds_t nfds, unsigned char *known, nfds_t i)
{
	for (nfds_t j = 0; !known[i] && j < nfds; j++)
		if (fds[j].fd == fds[i].fd) known[i] = known[j];
	if (known[i]) return known[i];
	__wasi_fdstat_t st;
	__wasi_errno_t err = __wasi_fd_fdstat_get(fds[i].fd, &st);
	known[i] = ASKED;
	if (err) return known[i] |= err == __WASI_ERRNO_BADF ? CLOSED : READS;
	if (st.fs_rights_base & __WASI_RIGHTS_FD_READ) known[i] |= READS;
	if (st.fs_filetype == __WASI_FILETYPE_SOCKET_STREAM || st.fs_filetype == __WASI_FILETYPE_SOCKET_DGRAM) known[i] |= SOCKET;
	if (st.fs_filetype == __WASI_FILETYPE_REGULAR_FILE) known[i] |= REGULAR;
	return known[i];
}

static int write_only(int known)
{
	return !(known & (READS | SOCKET | CLOSED));
}

static int poll_core(struct pollfd *fds, nfds_t nfds, int has_timeout, __wasi_timestamp_t timeout, const sigset_t *mask)
{
	__wasi_timestamp_t deadline = 0;
	if (has_timeout && __builtin_add_overflow(now_ns(), timeout, &deadline)) deadline = UINT64_MAX;
	unsigned char known[nfds + 1];
	memset(known, 0, sizeof known);
	int skip_watch = 0;
	int look = 0;
	int looked = 0;
	unsigned ran = __slicc_signals_run;
	for (nfds_t i = 0; i < nfds; i++)
		if (fds[i].fd >= 0 && (fds[i].events & (POLLRDNORM | POLLWRNORM)) != POLLWRNORM) look = 1;
	for (;;) {
		__wasi_subscription_t subs[2 * nfds + 1];
		__wasi_size_t ns = 0;
		int now = 0;
		for (nfds_t i = 0; i < nfds; i++) {
			struct pollfd *p = &fds[i];
			p->revents = 0;
			if (p->fd < 0) continue;
			if (look) {
				uintptr_t watch = p->events & (POLLRDNORM | POLLWRNORM) ? 0 : WATCH;
				if (watch || (p->events & POLLRDNORM))
					subs[ns++] = (__wasi_subscription_t){ .userdata = (uintptr_t)p | watch, .u.tag = __WASI_EVENTTYPE_FD_READ, .u.u.fd_read.file_descriptor = p->fd };
				if (p->events & POLLWRNORM)
					subs[ns++] = (__wasi_subscription_t){ .userdata = (uintptr_t)p, .u.tag = __WASI_EVENTTYPE_FD_WRITE, .u.u.fd_write.file_descriptor = p->fd };
				continue;
			}
			if (!(p->events & (POLLRDNORM | POLLWRNORM))) {
				int k = ask(fds, nfds, known, i);
				if (k & CLOSED) {
					p->revents = POLLNVAL;
					now++;
					continue;
				}
				if (skip_watch) continue;
				if (k & READS)
					subs[ns++] = (__wasi_subscription_t){ .userdata = (uintptr_t)p | WATCH, .u.tag = __WASI_EVENTTYPE_FD_READ, .u.u.fd_read.file_descriptor = p->fd };
				else
					subs[ns++] = (__wasi_subscription_t){ .userdata = (uintptr_t)p | WATCH, .u.tag = __WASI_EVENTTYPE_FD_WRITE, .u.u.fd_write.file_descriptor = p->fd };
				continue;
			}
			if (p->events & POLLRDNORM) {
				/* -36 (homescoop#975): a descriptor not open for reading (a pipe's
				 * write end) has no read events on Linux, so POLLIN asks nothing
				 * there; a hangup on it would hide POLLOUT. Sockets keep it. */
				int k = ask(fds, nfds, known, i);
				if (!write_only(k))
					subs[ns++] = (__wasi_subscription_t){ .userdata = (uintptr_t)p, .u.tag = __WASI_EVENTTYPE_FD_READ, .u.u.fd_read.file_descriptor = p->fd };
				else if (k & REGULAR) {
					/* -40 (homescoop#1119): a regular file is always ready on
					 * Linux, whatever its open mode. */
					p->revents |= POLLRDNORM;
					now++;
				} else if (!(p->events & POLLWRNORM) && !skip_watch)
					/* -40 (#1119): POLLIN alone on a pipe write end: Linux still
					 * reports POLLERR when its readers are gone. Watch it as for
					 * events 0 (a hangup gives POLLERR, writability nothing). */
					subs[ns++] = (__wasi_subscription_t){ .userdata = (uintptr_t)p | WATCH, .u.tag = __WASI_EVENTTYPE_FD_WRITE, .u.u.fd_write.file_descriptor = p->fd };
			}
			if (p->events & POLLWRNORM)
				subs[ns++] = (__wasi_subscription_t){ .userdata = (uintptr_t)p, .u.tag = __WASI_EVENTTYPE_FD_WRITE, .u.u.fd_write.file_descriptor = p->fd };
		}
		if (now || (looked && !mask && has_timeout && !timeout)) return now;
		if (looked && __slicc_signals_run != ran) { errno = EINTR; return -1; }
		if (!look && (has_timeout || skip_watch)) {
			__wasi_timestamp_t left = RECHECK_NS;
			if (has_timeout) {
				__wasi_timestamp_t t = now_ns();
				left = deadline > t ? deadline - t : 0;
				if (skip_watch && left > RECHECK_NS) left = RECHECK_NS;
			}
			subs[ns++] = (__wasi_subscription_t){ .u.tag = __WASI_EVENTTYPE_CLOCK, .u.u.clock.id = __WASI_CLOCKID_MONOTONIC, .u.u.clock.timeout = left ? left : 1 };
		}
		__wasi_event_t ev[ns ? ns : 1];
		__wasi_size_t ne = 0;
		__wasi_errno_t err = look ? __slicc_poll_look(subs, ev, ns, &ne)
			: looked ? __slicc_poll_wait(mask, subs, ev, ns, &ne)
			: __slicc_poll_masked(mask, subs, ev, ns, &ne);
		if (look && err == __WASI_ERRNO_INTR && !mask && has_timeout && !timeout) err = 0;
		if (err) { errno = err; return -1; }
		int quiet_watch = 0;
		for (__wasi_size_t i = 0; i < ne; i++) {
			const __wasi_event_t *e = &ev[i];
			if (e->type != __WASI_EVENTTYPE_FD_READ && e->type != __WASI_EVENTTYPE_FD_WRITE) continue;
			struct pollfd *p = (struct pollfd *)(uintptr_t)(e->userdata & ~WATCH);
			int watch = (e->userdata & WATCH) != 0;
			int gone = e->error == __WASI_ERRNO_PIPE || (!e->error && (e->fd_readwrite.flags & __WASI_EVENTRWFLAGS_FD_READWRITE_HANGUP));
			if (e->error == __WASI_ERRNO_BADF) p->revents |= POLLNVAL;
			else if (gone && look && e->type == __WASI_EVENTTYPE_FD_READ && write_only(ask(fds, nfds, known, p - fds))) {
				if (!(p->events & POLLWRNORM)) p->revents |= POLLERR;
			} else if (gone && e->type == __WASI_EVENTTYPE_FD_WRITE && watch) p->revents |= POLLERR;
			else if (gone && e->type == __WASI_EVENTTYPE_FD_WRITE && !(ask(fds, nfds, known, p - fds) & SOCKET)) {
				/* -34 (homescoop#629): a pipe or FIFO write end whose readers are
				 * gone is writable and in error, as Linux's pipe_poll says: POLLOUT|POLLERR
				 * (the write then fails with EPIPE). POLLHUP is the read end's. */
				p->revents |= POLLWRNORM | POLLERR;
			} else if (gone && e->type == __WASI_EVENTTYPE_FD_WRITE && !watch) {
				/* -36 (#975): a socket whose peer is gone: writable (the write
				 * fails with EPIPE) and hung up, POLLOUT|POLLHUP as on Linux. */
				p->revents |= POLLWRNORM | POLLHUP;
			} else if (e->error == __WASI_ERRNO_PIPE) p->revents |= POLLHUP;
			else if (e->error) p->revents |= POLLERR;
			else if (gone) {
				p->revents |= POLLHUP;
				/* -38 (homescoop#1133): an empty pipe or FIFO read end whose
				 * writers are gone is POLLHUP alone on Linux. slicc-kernel
				 * 1.125.0 (#1054) reports nbytes as the bytes a read gets at once,
				 * 0 when empty; older kernels say 1, so they keep POLLIN. Only
				 * pipes and FIFOs: a stream socket at EOF stays POLLIN|POLLHUP,
				 * and a non-hangup event never loses POLLIN. */
				if (!watch && e->type == __WASI_EVENTTYPE_FD_READ && !(e->fd_readwrite.nbytes == 0 && is_fifo(p->fd)))
					p->revents |= POLLRDNORM;
			} else if (watch) {
				quiet_watch = 1;
			} else {
				p->revents |= e->type == __WASI_EVENTTYPE_FD_READ ? POLLRDNORM : POLLWRNORM;
			}
		}
		int r = 0;
		for (nfds_t i = 0; i < nfds; i++) {
			if ((fds[i].revents & POLLHUP) && !(ask(fds, nfds, known, i) & SOCKET)) fds[i].revents &= ~POLLWRNORM;
			if (look && (fds[i].events & POLLRDNORM) && fds[i].revents == POLLWRNORM) {
				int k = ask(fds, nfds, known, i);
				if (write_only(k) && (k & REGULAR)) fds[i].revents |= POLLRDNORM;
			}
			if (fds[i].revents) r++;
		}
		if (r) return r;
		looked = look;
		if (look) {
			look = 0;
			skip_watch = quiet_watch;
			continue;
		}
		if (has_timeout && now_ns() >= deadline) return 0;
		if (quiet_watch) skip_watch = 1;
		else if (skip_watch) skip_watch = 0;
		else return 0;
	}
}

int poll(struct pollfd *fds, nfds_t nfds, int timeout)
{
	return poll_core(fds, nfds, timeout >= 0, timeout > 0 ? (__wasi_timestamp_t)timeout * 1000000 : 0, NULL);
}

int ppoll(struct pollfd *fds, nfds_t nfds, const struct timespec *timeout, const sigset_t *mask)
{
	__wasi_timestamp_t t = 0;
	if (timeout) {
		if (timeout->tv_sec < 0 || timeout->tv_nsec < 0 || timeout->tv_nsec >= 1000000000) { errno = EINVAL; return -1; }
		if (__builtin_mul_overflow((__wasi_timestamp_t)timeout->tv_sec, 1000000000, &t) || __builtin_add_overflow(t, (__wasi_timestamp_t)timeout->tv_nsec, &t)) t = UINT64_MAX;
	}
	return poll_core(fds, nfds, timeout != NULL, t, mask);
}
