// The POSIX calls of Blood's std, for wasm32-wasip1 on slicc-kernel.
//
// std has no table of its own for this target: it passes Darwin's flag values
// and reads Darwin's errno numbers and directory records; only struct stat has
// a WASI layout. These functions translate and call wasi-libc. Processes use
// the kernel's wasix_32v1 imports, file modes its slicc_fs imports.
//
// prelink.mjs drops the bloodc_ prefix and hides every other name, so a call
// to open() is this open() in Blood's code and wasi-libc's in here.
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h> // rename
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>
#include <wasi/api.h>

#define WASIX(name) __attribute__((import_module("wasix_32v1"), import_name(#name)))
#define SLICC_FS(name) __attribute__((import_module("slicc_fs"), import_name(#name)))

WASIX(proc_spawn3) int wasix_proc_spawn3(const char *name, uint32_t name_len, char *const *argv, uint32_t argc,
  char *const *envp, uint32_t envc, const void *ops, uint32_t op_count, const void *signals, uint32_t signal_count,
  uint32_t search_path, const char *path, uint32_t path_len, uint32_t *pid);
WASIX(proc_join) int wasix_proc_join(uint8_t *option_pid, uint32_t flags, uint8_t *status);
WASIX(proc_signal) int wasix_proc_signal(uint32_t pid, uint32_t sig);
WASIX(proc_id) int wasix_proc_id(uint32_t *pid);
WASIX(fd_pipe) int wasix_fd_pipe(int *r, int *w);
WASIX(fd_renumber) int wasix_fd_renumber(int from, int to); // dup2: `from` stays open
WASIX(fd_dup2) int wasix_fd_dup2(int fd, int min, int cloexec, int *out);
__attribute__((import_module("slicc"), import_name("flock"))) int slicc_flock(int fd, int op);
__attribute__((import_module("slicc"), import_name("cred_get"))) int slicc_cred_get(uint32_t ids[6]);
SLICC_FS(fd_owner) int slicc_fd_owner(int fd, uint32_t owner[2]);
SLICC_FS(path_owner) int slicc_path_owner(int dirfd, const char *path, int len, int flags, uint32_t owner[2]);
SLICC_FS(fd_chmod) int slicc_fd_chmod(int fd, int mode);
SLICC_FS(path_chmod) int slicc_path_chmod(int dirfd, const char *path, int len, int mode, int flags);
SLICC_FS(fd_mode) int slicc_fd_mode(int fd, uint32_t *mode);
SLICC_FS(path_mode) int slicc_path_mode(int dirfd, const char *path, int len, int flags, uint32_t *mode);


extern char **__blood_environ; // set by program.c

static uint32_t count(char *const *v) {
  uint32_t n = 0;
  while (v && v[n]) n++;
  return n;
}

// ---- errno -----------------------------------------------------------------

static int blood_errno;
int *bloodc___errno_location(void) { return &blood_errno; }

static int darwin_errno(int e) {
  switch (e) {
    case 0: return 0;
#define E(name, n) case name: return n;
    E(EPERM, 1) E(ENOENT, 2) E(ESRCH, 3) E(EINTR, 4) E(EIO, 5) E(ENXIO, 6) E(E2BIG, 7) E(ENOEXEC, 8) E(EBADF, 9)
    E(ECHILD, 10) E(EDEADLK, 11) E(ENOMEM, 12) E(EACCES, 13) E(EFAULT, 14) E(EBUSY, 16) E(EEXIST, 17) E(EXDEV, 18)
    E(ENODEV, 19) E(ENOTDIR, 20) E(EISDIR, 21) E(EINVAL, 22) E(ENFILE, 23) E(EMFILE, 24) E(ENOTTY, 25)
    E(ETXTBSY, 26) E(EFBIG, 27) E(ENOSPC, 28) E(ESPIPE, 29) E(EROFS, 30) E(EMLINK, 31) E(EPIPE, 32) E(EDOM, 33)
    E(ERANGE, 34) E(EAGAIN, 35) E(EINPROGRESS, 36) E(EALREADY, 37) E(ENOTSOCK, 38) E(EDESTADDRREQ, 39)
    E(EMSGSIZE, 40) E(EPROTOTYPE, 41) E(ENOPROTOOPT, 42) E(EPROTONOSUPPORT, 43) E(ENOTSUP, 45)
    E(EAFNOSUPPORT, 47) E(EADDRINUSE, 48) E(EADDRNOTAVAIL, 49) E(ENETDOWN, 50) E(ENETUNREACH, 51)
    E(ENETRESET, 52) E(ECONNABORTED, 53) E(ECONNRESET, 54) E(ENOBUFS, 55) E(EISCONN, 56) E(ENOTCONN, 57)
    E(ETIMEDOUT, 60) E(ECONNREFUSED, 61) E(ELOOP, 62) E(ENAMETOOLONG, 63) E(EHOSTUNREACH, 65) E(ENOTEMPTY, 66)
    E(EDQUOT, 69) E(ESTALE, 70) E(ENOLCK, 77) E(ENOSYS, 78) E(EOVERFLOW, 84) E(ECANCELED, 89) E(EIDRM, 90)
    E(ENOMSG, 91) E(EILSEQ, 92) E(EBADMSG, 94) E(EPROTO, 100) E(EOWNERDEAD, 105) E(ENOTRECOVERABLE, 104)
    // A path outside the mounted tree.
    E(ENOTCAPABLE, 13)
#undef E
    default: return 5;
  }
}

static int fail(int wasi) {
  blood_errno = darwin_errno(wasi);
  return -1;
}
static int check(int r) { return r < 0 ? fail(errno) : r; }
static int64_t check64(int64_t r) { return r < 0 ? fail(errno) : r; }

// ---- files -----------------------------------------------------------------

enum { D_AT_FDCWD = -2, D_AT_SYMLINK_NOFOLLOW = 0x20, D_AT_SYMLINK_FOLLOW = 0x40, D_AT_REMOVEDIR = 0x80 };

static int at_dir(int dirfd) { return dirfd == D_AT_FDCWD ? AT_FDCWD : dirfd; }

static int open_flags(int d) {
  static const int access[4] = { O_RDONLY, O_WRONLY, O_RDWR, O_RDWR };
  int f = access[d & 3];
  if (d & 0x4) f |= O_NONBLOCK;
  if (d & 0x8) f |= O_APPEND;
  if (d & 0x100) f |= O_NOFOLLOW;
  if (d & 0x200) f |= O_CREAT;
  if (d & 0x400) f |= O_TRUNC;
  if (d & 0x800) f |= O_EXCL;
  if (d & 0x100000) f |= O_DIRECTORY;
  return f;
}

// The kernel creates files 0666 less the umask. Another mode is set on a file
// this call created, and O_EXCL is what says that it did.
static int open_mode(int dirfd, const char *path, int darwin, unsigned mode) {
  int flags = open_flags(darwin);
  if (!(flags & O_CREAT) || (mode & 0777) == 0666) return check(openat(dirfd, path, flags));
  for (;;) {
    int fd = openat(dirfd, path, flags | O_EXCL);
    if (fd >= 0) {
      slicc_fd_chmod(fd, mode & 07777);
      return fd;
    }
    if (errno != EEXIST || (flags & O_EXCL)) return fail(errno);
    fd = openat(dirfd, path, flags & ~O_CREAT);
    if (fd >= 0 || errno != ENOENT) return check(fd);
  }
}

int bloodc_open(const char *path, int flags, ...) {
  va_list ap;
  va_start(ap, flags);
  unsigned mode = flags & 0x200 ? va_arg(ap, unsigned) : 0;
  va_end(ap);
  return open_mode(AT_FDCWD, path, flags, mode);
}
int bloodc_openat(int dirfd, const char *path, int flags, ...) {
  va_list ap;
  va_start(ap, flags);
  unsigned mode = flags & 0x200 ? va_arg(ap, unsigned) : 0;
  va_end(ap);
  return open_mode(at_dir(dirfd), path, flags, mode);
}

int bloodc_read(int fd, void *buf, size_t n) { return check(read(fd, buf, n)); }
int bloodc_write(int fd, const void *buf, size_t n) { return check(write(fd, buf, n)); }
int64_t bloodc_pread(int fd, void *buf, size_t n, int64_t at) { return check64(pread(fd, buf, n, at)); }
int64_t bloodc_pwrite(int fd, const void *buf, size_t n, int64_t at) { return check64(pwrite(fd, buf, n, at)); }
static void kqueue_closed(int fd);
int bloodc_close(int fd) {
  kqueue_closed(fd);
  return check(close(fd));
}
int bloodc_fsync(int fd) { return check(fsync(fd)); }
int bloodc_ftruncate(int fd, int64_t size) { return check(ftruncate(fd, size)); }
int bloodc_flock(int fd, int op) { // LOCK_SH, LOCK_EX, LOCK_NB and LOCK_UN have one value everywhere
  int e = slicc_flock(fd, op);
  return e ? fail(e) : 0;
}
int bloodc_isatty(int fd) { return isatty(fd); }
int bloodc_usleep(unsigned us) { return check(usleep(us)); }
int bloodc_getentropy(void *buf, size_t n) { return check(getentropy(buf, n)); }
int bloodc_dup2(int from, int to) {
  int e = from == to ? 0 : wasix_fd_renumber(from, to);
  return e ? fail(e) : to;
}

// WASI's filestat has the file type and no permissions or owner; those are the
// kernel's. Without users in the kernel there are no owners, and the ids are 0.
typedef struct { uint32_t mode, owner[2]; int no_mode, no_owner; } meta;
static int stat_done(struct stat *st, const meta *m) {
  st->st_mode |= m->no_mode ? (S_ISDIR(st->st_mode) ? 0755 : 0644) : m->mode & 07777;
  st->st_uid = m->no_owner ? 0 : m->owner[0];
  st->st_gid = m->no_owner ? 0 : m->owner[1];
  return 0;
}
int bloodc_fstat(int fd, struct stat *st) {
  meta m = { 0 };
  if (fstat(fd, st) < 0) return fail(errno);
  m.no_mode = slicc_fd_mode(fd, &m.mode);
  m.no_owner = slicc_fd_owner(fd, m.owner);
  return stat_done(st, &m);
}
static int stat_at(int dirfd, const char *path, struct stat *st, int nofollow) {
  meta m = { 0 };
  int len = strlen(path);
  if (fstatat(dirfd, path, st, nofollow ? AT_SYMLINK_NOFOLLOW : 0) < 0) return fail(errno);
  m.no_mode = slicc_path_mode(dirfd, path, len, nofollow, &m.mode);
  m.no_owner = slicc_path_owner(dirfd, path, len, nofollow, m.owner);
  return stat_done(st, &m);
}
uint32_t bloodc_geteuid(void) {
  uint32_t ids[6];
  return slicc_cred_get(ids) ? 0 : ids[1];
}
int bloodc_fstatat(int dirfd, const char *path, struct stat *st, int flags) {
  return stat_at(at_dir(dirfd), path, st, flags & D_AT_SYMLINK_NOFOLLOW ? 1 : 0);
}
int bloodc_lstat(const char *path, struct stat *st) { return stat_at(AT_FDCWD, path, st, 1); }

int bloodc_fchmod(int fd, int mode) {
  int e = slicc_fd_chmod(fd, mode & 07777);
  return e ? fail(e) : 0;
}
static int make_dir(int dirfd, const char *path, int mode) {
  if (mkdirat(dirfd, path, 0777) < 0) return fail(errno);
  if ((mode & 0777) != 0777) slicc_path_chmod(dirfd, path, strlen(path), mode & 07777, 0);
  return 0;
}
int bloodc_mkdir(const char *path, int mode) { return make_dir(AT_FDCWD, path, mode); }
int bloodc_mkdirat(int dirfd, const char *path, int mode) { return make_dir(at_dir(dirfd), path, mode); }
int bloodc_rmdir(const char *path) { return check(rmdir(path)); }
int bloodc_unlink(const char *path) { return check(unlink(path)); }
int bloodc_unlinkat(int dirfd, const char *path, int flags) {
  return check(unlinkat(at_dir(dirfd), path, flags & D_AT_REMOVEDIR ? AT_REMOVEDIR : 0));
}
int bloodc_rename(const char *from, const char *to) { return check(rename(from, to)); }
// renameatx_np with RENAME_EXCL, for files. The kernel has no hard links, and no
// rename that refuses a name in use. So this takes the name first, as an empty
// file that only O_EXCL can make, and then renames over it. Until then a reader
// sees that empty file, and it stays if the program is killed in between.
int blood_host_renameatx(int fd, const char *from, int fd2, const char *to, unsigned flags) {
  struct stat st;
  if (flags != 4) return fail(ENOTSUP);
  if (fstatat(at_dir(fd), from, &st, AT_SYMLINK_NOFOLLOW) < 0) return fail(errno);
  if (!S_ISREG(st.st_mode)) return fail(ENOTSUP);
  int taken = openat(at_dir(fd2), to, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW);
  if (taken < 0) return fail(errno);
  close(taken);
  if (renameat(at_dir(fd), from, at_dir(fd2), to) == 0) return 0;
  int e = errno;
  unlinkat(at_dir(fd2), to, 0);
  return fail(e);
}
int bloodc_link(const char *from, const char *to) { return check(link(from, to)); }
int bloodc_linkat(int fd, const char *from, int fd2, const char *to, int flags) {
  return check(linkat(at_dir(fd), from, at_dir(fd2), to, flags & D_AT_SYMLINK_FOLLOW ? AT_SYMLINK_FOLLOW : 0));
}
int64_t bloodc_readlink(const char *path, char *buf, size_t n) { return check64(readlink(path, buf, n)); }
int64_t bloodc_readlinkat(int dirfd, const char *path, char *buf, size_t n) {
  return check64(readlinkat(at_dir(dirfd), path, buf, n));
}
int bloodc_renameat(int fd, const char *from, int fd2, const char *to) {
  return check(renameat(at_dir(fd), from, at_dir(fd2), to));
}
int bloodc_faccessat(int dirfd, const char *path, int mode, int flags) {
  (void)flags;
  struct stat st;
  if (stat_at(at_dir(dirfd), path, &st, 0) < 0) return -1;
  int bits = (mode & 4 ? 0400 : 0) | (mode & 2 ? 0200 : 0) | (mode & 1 ? 0100 : 0);
  return (st.st_mode & bits) == (mode_t)bits ? 0 : fail(EACCES);
}

int64_t bloodc_getcwd(char *buf, size_t n) {
  char *cwd = getcwd(buf, n);
  if (!cwd) fail(errno);
  return (int64_t)(uintptr_t)cwd;
}

// Only O_NONBLOCK of the status flags, and close-on-exec, which holds for
// every descriptor here (see posix_spawnp).
int bloodc_fcntl(int fd, int cmd, ...) {
  va_list ap;
  va_start(ap, cmd);
  int arg = va_arg(ap, int);
  va_end(ap);
  int flags = 0, out = -1, e;
  switch (cmd) {
    case 0:  // F_DUPFD
    case 67: // F_DUPFD_CLOEXEC
      e = wasix_fd_dup2(fd, arg, 1, &out);
      return e ? fail(e) : out;
    case 1:  // F_GETFD: FD_CLOEXEC
      return fcntl(fd, F_GETFL) < 0 ? fail(errno) : fd > 2;
    case 2:  // F_SETFD
      return fcntl(fd, F_GETFL) < 0 ? fail(errno) : 0;
    case 3:  // F_GETFL
      flags = fcntl(fd, F_GETFL);
      if (flags < 0) return fail(errno);
      out = (flags & O_RDWR) == O_RDWR ? 2 : (flags & O_WRONLY) ? 1 : 0;
      return out | (flags & O_NONBLOCK ? 0x4 : 0) | (flags & O_APPEND ? 0x8 : 0);
    case 4:  // F_SETFL
      return check(fcntl(fd, F_SETFL, (arg & 0x4 ? O_NONBLOCK : 0) | (arg & 0x8 ? O_APPEND : 0)));
    case 51: // F_FULLFSYNC
    case 85: // F_BARRIERFSYNC
      return check(fsync(fd));
    default:
      return fail(EINVAL);
  }
}

int bloodc_poll(struct pollfd *fds, uint32_t n, int timeout) {
  static const short map[][2] = { { 0x1, POLLIN }, { 0x4, POLLOUT }, { 0x8, POLLERR }, { 0x10, POLLHUP }, { 0x20, POLLNVAL } };
  struct pollfd *w = calloc(n ? n : 1, sizeof *w);
  if (!w) return fail(ENOMEM);
  for (uint32_t i = 0; i < n; i++) {
    w[i].fd = fds[i].fd;
    for (int k = 0; k < 2; k++) if (fds[i].events & map[k][0]) w[i].events |= map[k][1];
  }
  int r = poll(w, n, timeout);
  int e = errno;
  for (uint32_t i = 0; i < n; i++) {
    fds[i].revents = 0;
    for (int k = 0; r > 0 && k < 5; k++) if (w[i].revents & map[k][1]) fds[i].revents |= map[k][0];
  }
  free(w);
  return r < 0 ? fail(e) : r;
}

// kqueue over poll: what Blood waits for its children's output with. The
// descriptor is a placeholder that keeps the number taken. One thread, so a
// user event can only be one already triggered.
typedef struct { uint64_t ident; int16_t filter; uint16_t flags; uint32_t fflags; int64_t data; uint64_t udata, ext[2]; } kev;
_Static_assert(sizeof(kev) == 48, "struct kevent64_s");
enum { KREAD = -1, KWRITE = -2, KUSER = -10, EV_ADD = 1, EV_DELETE = 2, EV_DISABLE = 8, EV_ENABLE = 4, EV_ONESHOT = 0x10,
  EV_CLEAR = 0x20, EV_RECEIPT = 0x40,
  EV_UDATA_SPECIFIC = 0x100, EV_ERROR = 0x4000, EV_EOF = 0x8000, NOTE_TRIGGER = 0x1000000, ERROR_EVENTS = 2 };
typedef struct kq { struct kq *next; int fd; uint32_t n, cap; struct { kev e; int off, hit; } *w; } kq;
static kq *queues;

static kq *kqueue_of(int fd) {
  kq *q = queues;
  while (q && q->fd != fd) q = q->next;
  return q;
}
// Closing a descriptor takes its watches with it, and Blood counts on that.
static void kqueue_closed(int fd) {
  for (kq *q = queues; q; q = q->next) for (uint32_t i = q->n; i-- > 0;)
    if (q->w[i].e.filter != KUSER && q->w[i].e.ident == (uint64_t)fd) q->w[i] = q->w[--q->n];
  for (kq **at = &queues, *q; (q = *at); at = &q->next) if (q->fd == fd) {
    *at = q->next;
    free(q->w);
    free(q);
    return;
  }
}
int blood_host_kqueue(void) {
  kq *q = calloc(1, sizeof *q);
  if (!q) return fail(ENOMEM);
  q->fd = open("/dev/null", O_RDONLY);
  if (q->fd < 0) {
    free(q);
    return fail(errno);
  }
  q->next = queues;
  queues = q;
  return q->fd;
}
static int same_watch(const kev *a, const kev *b) { // EV_UDATA_SPECIFIC: udata is part of the key
  return a->ident == b->ident && a->filter == b->filter && (a->flags & EV_UDATA_SPECIFIC) == (b->flags & EV_UDATA_SPECIFIC)
    && (!(a->flags & EV_UDATA_SPECIFIC) || a->udata == b->udata);
}
static int kqueue_change(kq *q, const kev *c) { // 0 or an errno
  uint32_t i = 0;
  while (i < q->n && !same_watch(&q->w[i].e, c)) i++;
  if (c->filter != KREAD && c->filter != KWRITE && c->filter != KUSER) return ENOTSUP;
  if (i == q->n) {
    if (!(c->flags & EV_ADD)) return ENOENT;
    if (c->filter != KUSER && fcntl(c->ident, F_GETFL) < 0) return EBADF;
    if (q->n == q->cap) {
      uint32_t cap = q->cap ? q->cap * 2 : 8;
      void *w = realloc(q->w, cap * sizeof *q->w);
      if (!w) return ENOMEM;
      q->w = w;
      q->cap = cap;
    }
    q->n++;
    q->w[i].e = *c;
    q->w[i].off = q->w[i].hit = 0;
  } else if (c->flags & EV_DELETE) {
    q->w[i] = q->w[--q->n];
    return 0;
  } else if (c->flags & EV_ADD) {
    q->w[i].e = *c;
  }
  if (c->flags & EV_DISABLE) q->w[i].off = 1;
  if (c->flags & EV_ENABLE) q->w[i].off = 0;
  if (c->filter == KUSER && (c->fflags & NOTE_TRIGGER)) q->w[i].hit = 1;
  return 0;
}
int blood_host_kevent64(int fd, const kev *changes, int nchanges, kev *events, int nevents, unsigned flags, const int64_t *timeout) {
  kq *q = kqueue_of(fd);
  if (!q) return fail(EBADF);
  int out = 0;
  for (int i = 0; i < nchanges; i++) {
    kev c = changes[i]; // events may be the same array
    int e = kqueue_change(q, &c);
    if (!e && !(c.flags & EV_RECEIPT)) continue;
    if (out == nevents) return e ? fail(e) : out;
    c.flags |= EV_ERROR;
    c.data = darwin_errno(e);
    events[out++] = c;
  }
  if (out || nevents == 0 || (flags & ERROR_EVENTS)) return out;
  struct pollfd *p = calloc(q->n + 1, sizeof *p);
  if (!p) return fail(ENOMEM);
  int64_t ms = timeout ? timeout[0] * 1000 + (timeout[1] + 999999) / 1000000 : -1;
  for (uint32_t i = 0; i < q->n; i++) {
    int user = q->w[i].e.filter == KUSER;
    p[i].fd = user || q->w[i].off ? -1 : (int)q->w[i].e.ident;
    p[i].events = q->w[i].e.filter == KREAD ? POLLIN : POLLOUT;
    if (user && q->w[i].hit && !q->w[i].off) ms = 0;
  }
  int r = poll(p, q->n, ms > INT32_MAX ? INT32_MAX : (int)ms);
  if (r < 0) {
    int e = errno;
    free(p);
    return fail(e);
  }
  for (uint32_t i = q->n; i-- > 0 && out < nevents;) { // from the end: a one-shot watch is removed
    int user = q->w[i].e.filter == KUSER;
    if (q->w[i].off || !(user ? q->w[i].hit : p[i].revents)) continue;
    kev e = q->w[i].e;
    e.flags &= EV_CLEAR | EV_ONESHOT;
    e.data = user ? 0 : 1;
    if (!user && (p[i].revents & (POLLHUP | POLLERR | POLLNVAL))) e.flags |= EV_EOF;
    events[out++] = e;
    if (e.flags & EV_CLEAR) q->w[i].hit = 0;
    if (e.flags & EV_ONESHOT) q->w[i] = q->w[--q->n];
  }
  free(p);
  return out;
}

// Darwin's struct dirent: d_ino 0, d_seekoff 8, d_reclen 16, d_namlen 18,
// d_type 20, d_name 21. fd_readdir takes the cookie, which *base holds.
int64_t blood_host_getdirentries(int fd, uint8_t *buf, size_t size, int64_t *base) {
  size_t cap = size < 4096 ? 4096 : size > 65536 ? 65536 : size, put = 0;
  uint8_t *raw = malloc(cap);
  if (!raw) return fail(ENOMEM);
  uint64_t cookie = *base;
  for (;;) {
    __wasi_size_t used = 0;
    __wasi_errno_t e = __wasi_fd_readdir(fd, raw, cap, cookie, &used);
    if (e) {
      free(raw);
      return fail(e);
    }
    size_t at = 0;
    int full = 0;
    while (at + sizeof(__wasi_dirent_t) <= used) {
      __wasi_dirent_t d;
      memcpy(&d, raw + at, sizeof d);
      if (at + sizeof d + d.d_namlen > used) break;
      size_t rec = (21 + d.d_namlen + 1 + 7) & ~(size_t)7;
      if (put + rec > size) {
        full = 1;
        break;
      }
      uint16_t rec16 = rec, len16 = d.d_namlen;
      uint8_t type = 0; // DT_UNKNOWN
      if (d.d_type == __WASI_FILETYPE_DIRECTORY) type = 4;
      else if (d.d_type == __WASI_FILETYPE_REGULAR_FILE) type = 8;
      else if (d.d_type == __WASI_FILETYPE_SYMBOLIC_LINK) type = 10;
      else if (d.d_type == __WASI_FILETYPE_CHARACTER_DEVICE) type = 2;
      // Zero means a deleted record to a Darwin reader.
      uint64_t ino = d.d_ino ? d.d_ino : 1;
      memset(buf + put, 0, rec);
      memcpy(buf + put, &ino, 8);
      memcpy(buf + put + 8, &d.d_next, 8);
      memcpy(buf + put + 16, &rec16, 2);
      memcpy(buf + put + 18, &len16, 2);
      buf[put + 20] = type;
      memcpy(buf + put + 21, raw + at + sizeof d, d.d_namlen);
      put += rec;
      cookie = d.d_next;
      at += sizeof d + d.d_namlen;
    }
    if (put || full || used < cap) {
      free(raw);
      if (!put && full) return fail(EINVAL);
      *base = cookie;
      return put;
    }
    // One name longer than the buffer: ask again with a larger one.
    uint8_t *more = realloc(raw, cap *= 2);
    if (!more) {
      free(raw);
      return fail(ENOMEM);
    }
    raw = more;
  }
}

// _NSGetExecutablePath: std-store/ and share/ are found beside this path.
#define SELF "BLOOD_WASI_SELF"
int blood_host_executable_path(char *buf, uint32_t *size) {
  const char *self = getenv(SELF);
  if (!self) self = "";
  size_t need = strlen(self) + 1;
  if (need > *size) {
    *size = need;
    return -1;
  }
  memcpy(buf, self, need);
  return 0;
}

// ---- processes -------------------------------------------------------------

typedef struct {
  uint8_t cmd; // 0 close, 1 dup2, 2 open, 3 chdir
  uint32_t fd, src;
  const char *path;
  uint32_t path_len, lookup;
  uint16_t oflags;
  uint64_t rights, inheriting;
  uint16_t fdflags;
} fd_op;
_Static_assert(sizeof(fd_op) == 56 && __builtin_offsetof(fd_op, oflags) == 24 && __builtin_offsetof(fd_op, rights) == 32
  && __builtin_offsetof(fd_op, fdflags) == 48, "wasix proc_spawn3 fd operation");

// Darwin's posix_spawn_file_actions_t is one pointer, and Blood's is too.
typedef struct {
  uint32_t n;
  fd_op op[];
} actions;

static int add_op(actions **fa, fd_op op) {
  uint32_t n = *fa ? (*fa)->n : 0;
  actions *a = realloc(*fa, sizeof *a + (n + 1) * sizeof(fd_op));
  if (!a) return 12;
  if (op.path) {
    op.path = strdup(op.path);
    if (!op.path) return *fa = a, a->n = n, 12;
  }
  a->op[n] = op;
  a->n = n + 1;
  *fa = a;
  return 0;
}
int bloodc_posix_spawn_file_actions_init(actions **fa) { return *fa = NULL, 0; }
int bloodc_posix_spawn_file_actions_destroy(actions **fa) {
  if (*fa) for (uint32_t i = 0; i < (*fa)->n; i++) free((char *)(*fa)->op[i].path);
  free(*fa);
  return *fa = NULL, 0;
}
int bloodc_posix_spawn_file_actions_adddup2(actions **fa, int from, int to) {
  return add_op(fa, (fd_op){ .cmd = 1, .fd = to, .src = from });
}
int bloodc_posix_spawn_file_actions_addopen(actions **fa, int fd, const char *path, int flags, uint16_t mode) {
  (void)mode;
  int access = flags & 3;
  return add_op(fa, (fd_op){ .cmd = 2, .fd = fd, .path = path, .path_len = strlen(path),
    .oflags = (flags & 0x200 ? __WASI_OFLAGS_CREAT : 0) | (flags & 0x400 ? __WASI_OFLAGS_TRUNC : 0) | (flags & 0x800 ? __WASI_OFLAGS_EXCL : 0),
    .rights = (access != 1 ? __WASI_RIGHTS_FD_READ : 0) | (access ? __WASI_RIGHTS_FD_WRITE : 0),
    .fdflags = flags & 0x8 ? __WASI_FDFLAGS_APPEND : 0 });
}
int bloodc_posix_spawn_file_actions_addchdir_np(actions **fa, const char *path) {
  return add_op(fa, (fd_op){ .cmd = 3, .path = path, .path_len = strlen(path) });
}

// Process groups and signal masks: the kernel's defaults are what Blood asks
// for, and a child stays in the terminal's group, so Ctrl-C reaches it.
int bloodc_posix_spawnattr_init(void *a) { return (void)a, 0; }
int bloodc_posix_spawnattr_destroy(void *a) { return (void)a, 0; }
int bloodc_posix_spawnattr_setflags(void *a, short flags) { return (void)a, (void)flags, 0; }
int bloodc_posix_spawnattr_setpgroup(void *a, int group) { return (void)a, (void)group, 0; }
int bloodc_posix_spawnattr_setsigdefault(void *a, const void *set) { return (void)a, (void)set, 0; }
int bloodc_posix_spawnattr_setsigmask(void *a, const void *set) { return (void)a, (void)set, 0; }

static const char *env_of(char *const *envp, const char *key) {
  size_t n = strlen(key);
  for (; *envp; envp++) if (!strncmp(*envp, key, n) && (*envp)[n] == '=') return *envp + n + 1;
  return NULL;
}

// Returns the error, as posix_spawnp does. This module never imports
// fd_fdflags_set, so the kernel closes every descriptor above 2 in the child
// except those the actions put there.
int bloodc_posix_spawnp(int *pid, const char *file, actions **fa, const void *attr, char *const *argv, char *const *envp) {
  (void)attr;
  if (!envp) envp = __blood_environ;
  uint32_t envc = count(envp);
  char **env = malloc((envc + 2) * sizeof *env);
  char *pwd = NULL;
  if (!env) return 12;
  uint32_t kept = 0; // BLOOD_WASI_SELF is about this program, not its child
  for (uint32_t i = 0; i < envc; i++) if (strncmp(envp[i], SELF "=", sizeof SELF)) env[kept++] = envp[i];
  envc = kept;
  // A WASI program learns its directory from PWD.
  const char *dir = NULL;
  for (uint32_t i = 0; fa && *fa && i < (*fa)->n; i++) if ((*fa)->op[i].cmd == 3) dir = (*fa)->op[i].path;
  char *cwd = dir && dir[0] == '/' ? strdup(dir) : getcwd(NULL, 0);
  const char *below = dir && dir[0] != '/' ? dir : "";
  if (cwd) pwd = malloc(strlen(cwd) + strlen(below) + 6);
  if (pwd) {
    strcpy(stpcpy(stpcpy(stpcpy(pwd, "PWD="), cwd), *below ? "/" : ""), below);
    uint32_t at = 0;
    while (at < envc && strncmp(env[at], "PWD=", 4)) at++;
    env[at] = pwd;
    if (at == envc) envc++;
  }
  free(cwd);
  const char *path = env_of(envp, "PATH");
  if (!path) path = getenv("PATH");
  if (!path) path = "";
  uint32_t child = 0;
  int e = wasix_proc_spawn3(file, strlen(file), argv, count(argv), env, envc, fa && *fa ? (*fa)->op : NULL,
    fa && *fa ? (*fa)->n : 0, NULL, 0, !strchr(file, '/'), path, strlen(path), &child);
  free(pwd);
  free(env);
  if (e) return darwin_errno(e);
  if (pid) *pid = child;
  return 0;
}

int bloodc_waitpid(int pid, int *status, int options) {
  uint8_t who[8] = { pid > 0 }, st[8] = { 0 };
  memcpy(who + 4, &pid, 4);
  int e = wasix_proc_join(who, options & 1, st);
  if (e) return fail(e);
  if (st[0] == 0) return 0;
  int child;
  memcpy(&child, who + 4, 4);
  if (status) *status = st[0] == 2 ? st[4] & 0x7f : st[2] << 8;
  return child;
}
int bloodc_getpid(void) {
  uint32_t pid = 0;
  wasix_proc_id(&pid);
  return pid;
}
int bloodc_kill(int pid, int sig) {
  int e = wasix_proc_signal(pid < 0 ? -pid : pid, sig);
  return e ? fail(e) : 0;
}
int bloodc_pipe(int *fds) {
  int e = wasix_fd_pipe(&fds[0], &fds[1]);
  return e ? fail(e) : 0;
}

// ---- the rest --------------------------------------------------------------

// Blood's stand-ins copy byte by byte, and its strtod returns 0. This brings
// wasi-libc's into the object; the linker drops the table and what nobody calls.
void *const from_libc[] = { memcpy, memmove, memset, memcmp, memchr, strlen, strcmp, strtod, strtoll, strtoull };

int bloodc_getrlimit(int resource, uint64_t *limit) {
  limit[0] = limit[1] = resource == 8 ? 1024 : INT64_MAX; // RLIMIT_NOFILE, else RLIM_INFINITY
  return 0;
}
int bloodc_sigprocmask(int how, const void *set, uint32_t *old) {
  (void)how, (void)set;
  if (old) *old = 0;
  return 0;
}
int bloodc_sigpending(uint32_t *set) { return *set = 0, 0; }
int64_t bloodc_dlopen(const char *path, int mode) { return (void)path, (void)mode, 0; }
int64_t bloodc_dlsym(int64_t lib, const char *name) { return (void)lib, (void)name, 0; }
int bloodc_dlclose(int64_t lib) { return (void)lib, -1; }
int bloodc_dladdr(int64_t at, void *info) { return (void)at, (void)info, 0; }
