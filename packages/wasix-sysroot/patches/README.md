# wasix-sysroot local patches

## `fcntl.c` — F_SETFD CLOEXEC precedence (wasix-libc main)

Upstream:
`libc-bottom-half/cloudlibc/src/libc/fcntl/fcntl.c` (wasix-org/wasix-libc `main`)

```c
__wasi_fdflagsext_t fd_flags = flags | FD_CLOEXEC ? __WASI_FDFLAGSEXT_CLOEXEC : 0;
```

`|` binds tighter than `?:`, so the condition is always true. Every
`fcntl(fd, F_SETFD, x)` — including `x = 0` to clear close-on-exec — sets
`__WASI_FDFLAGSEXT_CLOEXEC`. Perl clears CLOEXEC on fds `<= $^F` (0..2);
stdio then closes across `exec`, and `autoconf`'s `exec autom4te` loses
stdin/out/err.

Fixed:

```c
__wasi_fdflagsext_t fd_flags =
    (flags & FD_CLOEXEC) ? __WASI_FDFLAGSEXT_CLOEXEC : 0;
```

`build.sh` compiles this object (static + PIC) and replaces `fcntl.o` in
every shipped `libc.a`. No upstream report (project rule).

## `../slicc_stat_owner.c` — st_uid/st_gid = getuid()/getgid()

WASI filestat has no owner. Replaces `fstat.o` + `fstatat.o` so public
`stat`/`lstat`/`fstat`/`fstatat` (all via `__wasilibc_nocwd_fstatat` or
`fstat`) report the slicc identity uid/gid (1000). `chown`/`fchown` stay
upstream no-ops.

## `posix.c`, `at_fdcwd.c` — file modes via `slicc_fs` (homescoop#169)

Upstream: `libc-bottom-half/sources/{posix.c,at_fdcwd.c}` at wasix-libc
tag `v2025-09-02.1` (sha256 `2415a912…` / `c0362278…`). WASI has no call
that sets a mode, so upstream `chmod`/`fchmod`/`fchmodat` return 0,
`umask` echoes its argument, and `open`/`mkdir` drop the mode.

These copies call the kernel's `slicc_fs` imports (slicc-kernel#197, #208):
`fd_chmod(fd, mode)`, `path_chmod(dirfd, path, len, mode, flags)`
(flag 1 = no-follow) and `umask(mask, *old)`.

- `chmod`, `fchmod`, `fchmodat` call the imports.
- `umask` is read from the kernel once per process (slicc_fs.umask always
  sets, so the first read sets 0 and restores) and cached; `umask()` updates
  kernel and cache. Without slicc_fs it is a process-local value (022).
- `open`/`openat` with `O_CREAT`: the kernel creates files `0666 & ~umask`
  itself (slicc-kernel#208), so a mode that comes out the same costs nothing
  extra. Another mode is set with one `fd_chmod` on a fresh create only;
  freshness comes from `O_EXCL` (try the exclusive create, on `EEXIST` open
  the existing file), never from a stat first. `mkdir`/`mkdirat` call
  `path_chmod` only when the mode differs from `0777 & ~umask`.
- `ENOSYS` (an older kernel) is success: behaviour stays as upstream.

The read side is in `../slicc_stat_owner.c`: `fstat` and
`__wasilibc_nocwd_fstatat` (so `stat`/`lstat`/`fstatat`) OR the bits from
`slicc_fs.fd_mode(fd, *mode)` / `path_mode(dirfd, path, len, flags, *mode)`
into `st_mode`. Without them `st_mode` has only the file type, as upstream.

Cert: `test/run-modes.mjs --tarball <package.tgz>` (cert/meta.json, harness
host-node) builds `test/modes.c` against the tarball and runs `test/modes.mjs`
on the kernel's Node entry. `test/run-bench.mjs --tarball <package.tgz>`
times creates (`test/bench-create.c`) against the published -15, interleaved,
medians.

`build-incremental.sh` compiles both files (static + PIC, the shipped
objects' target features) and replaces `posix.o` and `at_fdcwd.o` in every
`libc.a`. It first checks that each patched object defines every symbol
the shipped one did.

## -18: `pselect.c`, `chdir.c`, `__tz.c`, `socketpair.c`, `sigaction.c`

All from wasix-libc tag `v2025-09-02.1`. `build-incremental.sh` replaces `pselect.o`, `chdir.o`, `__tz.o`, `socketpair.o` and `sigaction.o` in every `libc.a`, after checking that each patched object defines every symbol the shipped one did.

- **`pselect.c`** (`select` calls it), homescoop#195:
  - A non-empty `errorfds` is accepted and comes back empty. WASI poll has no exceptional conditions, and `POLLPRI == POLLIN` here. Upstream failed with ENOSYS, which broke `select(r, w, x)` in perl, python, ruby and C.
  - With only `errorfds` and no timeout it waits, as POSIX does.
  - The relative timeout is computed directly. Upstream reused `common/time.h`'s absolute-time clamp, which turns `tv_sec <= 0` into 1 ns, so every sub-second `select`/`pselect` returned at once.
- **`chdir.c`**, homescoop#196: `chdir()` resolves the path with `realpath()` and passes the physical absolute path to both the libc cwd cache and `__wasi_chdir`. `..` and relative paths after a symlinked `cd` then start from the real directory. There is still no `fchdir`: the kernel's `/proc/self/fd` does not name directory fds.
- **`__tz.c`**, homescoop#193: musl's TZ code, which wasix-libc compiled out in favour of a UTC-only `__secs_to_zone`, is enabled again.
  - POSIX rule strings work, for example `EST5EDT,M3.2.0,M11.1.0`.
  - TZif files (`TZ=:/path`, `/usr/share/zoneinfo/<name>`, `/etc/localtime`) are read into memory instead of mmap'd, since mmap would need `-lwasi-emulated-mman`.
  - Zone names only resolve once a zoneinfo tree exists.
  - `__secs_to_zone` keeps wasix-libc's `int *offset`.
- **`socketpair.c`:** upstream wasix-libc 2025b44a5d, backported. `SOCK_NONBLOCK`/`SOCK_CLOEXEC` in the type are applied to both ends instead of reaching `sock_pair` as part of the type. Its fcntl half is `fcntl.c` above.
- **`sigaction.c`** (musl `src/signal/sigaction.c`), agreed with slicc-kernel:
  - Every `sigaction()` that sets a disposition also calls the import `slicc.sigaction_set(sig, disposition, sa_flags)`. The disposition is 0 for `SIG_DFL`, 1 for `SIG_IGN` and 2 for a handler; `sa_flags` are passed raw. The kernel can then apply `SIG_DFL` itself and deliver only handled signals to `__wasm_signal`. A kernel without the import answers ENOSYS, which is ignored, so behaviour there is unchanged.
  - `__wasm_signal` honours `SA_RESETHAND`: the disposition goes back to `SIG_DFL` (reported to the kernel as 0) before the handler runs. Upstream ignored the flag.
  - `__wasm_signal` never calls through `SIG_IGN`.
  - `raise()` uses `thread_signal`, which slicc-kernel does not deliver yet, so the probe signals itself with `kill(getpid(), …)`.

## -19: `setitimer.c`, `getitimer.c`, `clock_nanosleep.c`, `sleep.c`, `raise.c`, `pthread_kill.c`

All from wasix-libc tag `v2025-09-02.1`. `build-incremental.sh` replaces these members in every `libc.a`, after the symbol check.

Before -19 the variants differed: `sysroot-ehpic` and `sysroot-exnref-ehpic` had wasix-python's setitimer and EINTR libc patches, and `sysroot`, `sysroot-eh` and `sysroot-exnref-eh` had upstream's. -19 also drops the `libc.a.bak-*` archives those patches left in `sysroot-ehpic`.

- **`setitimer.c`** (`alarm` calls it):
  - `ITIMER_REAL` calls `wasix_32v1.proc_raise_interval2(SIGALRM, it_value ns, it_interval ns, repeat)`, so `alarm(N)` and one-shot timers fire.
  - Upstream passed only `it_interval` to the 3-arg `proc_raise_interval`, so `alarm(N)`, whose interval is 0, cancelled the timer.
  - `ITIMER_VIRTUAL` and `ITIMER_PROF` fail with EINVAL. WASIX has no CPU-time clocks, and a wall-clock SIGVTALRM/SIGPROF (or the SIGALRM upstream armed) would kill a program that asked for a profiling timer.
  - Out-of-range `tv_usec` is EINVAL.
  - The armed REAL timer is kept on the monotonic clock, so `old` reports the time left. That is what `alarm()` returns.
  - The import has a private C name, because `sysroot-ehpic`'s `__wasixlibc_real.o` already defines `__wasi_proc_raise_interval2`.
- **`getitimer()`** (in `getitimer.c` until -21, in `setitimer.c` since -22): `ITIMER_REAL` reports the time left until the next expiry, plus the interval. The others are -1 EINVAL. Upstream returned EINVAL as a value and left the struct alone.
- **`clock_nanosleep.c`** (`nanosleep`, `usleep`): a relative sleep that a signal cuts short returns EINTR and the time left (`rem`), as on Linux.
  - Upstream answered ENOTSUP for every failure.
  - slicc-kernel ends the clock wait early but reports the clock as expired, so a relative sleep that ends more than 1 ms early counts as interrupted.
  - An explicit EINTR from the kernel is honoured too. That is what the PIC variants see, since their modules import `fd_fdflags_set`.
  - `rqtp` and `rmtp` may be the same struct (`sleep()`, `nanosleep(&ts, &ts)` retry loops): the request is copied first and `*rmtp` written last.
- **`sleep.c`:** an interrupted `sleep()` returns the whole seconds left (`rem.tv_sec`), as musl does. Upstream returned all of them.
- **`raise.c`** (until -51): `raise()` signals the process through `proc_signal(getpid())`, as `kill()` does, and sets errno on failure.
  - Upstream used `thread_signal`, which slicc-kernel does not deliver for the main thread, so the handler never ran. slicc-kernel#250 will add per-thread delivery.
  - Upstream also returned the WASI errno as `raise()`'s result.
- **`pthread_kill.c`** (until -51): a target with the main thread's placeholder tid (`0x3fffffff`, which the kernel does not know: ESRCH) is signalled through `proc_signal(getpid())`. Other threads keep `thread_signal`. A bad signal number is EINVAL.
## -20: `../slicc_identity.c` — credentials from slicc-kernel (homescoop#207)

Needs slicc-kernel ≥ 1.44.0 (K1, slicc-kernel#251).

- **Ids come from the kernel.** `getuid`/`geteuid`/`getgid`/`getegid`, `getresuid`/`getresgid` and `getgroups` ask it through the `slicc` module's `cred_get` and `groups_get`. The set calls (`setuid`, `seteuid`, `setreuid`, `setresuid`, the gid versions and `setgroups`) go through `cred_set` and `groups_set`. Linux's rules apply:
  - `setuid`/`setgid` set all three ids for a privileged caller and only the effective id otherwise;
  - `setreuid`/`setregid` update the saved id as Linux does;
  - the kernel enforces the POSIX permissions (EPERM, EINVAL).
- **Members replaced.** `build-incremental.sh` removes cloudlibc's no-op `setuid.o`, `seteuid.o`, `setgid.o`, `setegid.o` and the ENOTSUP `setgroups.o`. The fixed uid 1000 `slicc_identity.o` is replaced.
- **Names come from the files.** The static `user`/1000 passwd entry is gone. musl's own `getpwent.o`, `getpw_r.o`, `getgrent.o` and `getgr_r.o`, compiled from the libc tag, read the kernel's real `/etc/passwd` and `/etc/group`.
- **Headers.** `unistd.h` declares `getgroups`, `setreuid`/`setregid` and `setresuid`/`setresgid`/`getresuid`/`getresgid`, which wasi-libc had hidden.
- **No fallback.** On a kernel without K1 the imports answer ENOSYS:
  - the getters return `(uid_t)-1`;
  - `getgroups` and every setter return -1 with errno ENOSYS;
  - `getpw*`/`getgr*` find nothing unless `/etc/passwd` exists.

### -20: `__tz.c` — `%Z` for a copied `tm_zone`

musl's `__tm_to_tzname` (used by `strftime("%Z")`) prints `tm_zone` only if it is one of musl's own pointers: `__tzname[0/1]`, `__utc`, or the loaded TZif abbreviations. Any other pointer prints `""`, which guards against garbage pointers in a caller's `struct tm`.

CPython's `time.strftime` builds `struct tm` from a tuple, so its `tm_zone` points at a Python-owned copy and `%Z` was always empty. -20 maps a pointer whose text equals a name this tz knows (`__tzname[0/1]`, `UTC`, a TZif abbreviation) to musl's string. Anything else, NULL included, still prints `""` (`test/tzname.c`).

## -21: `tcgetattr.c`, `tcsetattr.c`, `tcflush.c`, `tcdrain.c`, `ioctl.c`, `isatty.c` — terminals per descriptor (`slicc_tty.h`)

slicc-kernel's `slicc_tty` module (slicc-kernel#289) answers per file descriptor. All three calls return 0 or a WASI errno:
- `tcgetattr(fd, out)` and `tcsetattr(fd, actions, in)` carry musl's 60-byte wasm32 `struct termios`.
- `winsize(fd, out)` fills in the window size.
- A fd that is no terminal gets ENOTTY, and a closed fd EBADF.

The six members change as follows:

- **`tcgetattr`/`tcsetattr`:** the whole termios goes to the kernel, so `cfmakeraw` + `tcsetattr` is really raw: ISIG, IEXTEN, OPOST, `c_iflag` and `c_cc` included (homescoop #247). Before, `tty_set` carried only echo and canonical mode, so ^C still raised SIGINT.
- **`ioctl`:** `TCGETS`/`TCSETS`/`TCSETSW`/`TCSETSF` go through the above (Linux's request numbers, defined in `slicc_tty.h`, since wasi-libc's `sys/ioctl.h` has none).
  - `TIOCGWINSZ` asks per fd: a pipe or a file is ENOTTY (#279), where `tty_get` answered 80x24.
  - `TIOCSWINSZ` is a no-op on a terminal (the size is the page's) and ENOTTY elsewhere.
- **`isatty`:** `winsize(fd) == 0`.
- **`tcflush`:** TCIFLUSH/TCIOFLUSH re-apply the current termios with TCSAFLUSH; TCOFLUSH has nothing to drop.
- **`tcdrain`:** succeeds on a valid fd, since output is written at once.
- **Older kernels:** a kernel without `slicc_tty` answers ENOSYS, and every call falls back to the -20 code (`tty_get`/`tty_set`, `fd_fdstat` for `isatty`).

### -21: `../slicc_stat_owner.c` — file type from `slicc_fs`

`fstat` and `fstatat` (so `stat`/`lstat`) already took the permission bits from slicc-kernel's `slicc_fs` `fd_mode`/`path_mode`.

When that mode also carries type bits (Linux numbering, `& 0170000`), -21 maps them to WASIX's `__mode_t.h` and they replace the WASI filetype: FIFO 0o010000 becomes 0o140000, socket 0o140000 becomes 0o160000, and the rest are equal. WASI has no FIFO filetype, so a pipe can only be `S_ISFIFO` this way (ruby's popen `r+`, python's asyncio pipe transports).

A mode without type bits keeps the WASI filetype, which is how every kernel before r99's `fd_mode`-on-pipes change behaves (`test/fifo.c`).

## -22: libc generation marker, and the itimer helper made static

- **`slicc.libc` custom section.** Every `crt1*.o` (crt1, crt1-command, crt1-reactor; 5 variants) is merged (`wasm-ld -r`) with an object holding a wasm custom section `slicc.libc` = `wasix-sysroot <version>`, here `wasix-sysroot 2025.9.30-22`. Every program links a crt1, and wasm-ld copies custom sections into the output, so every program built on -22 or later carries it; it costs nothing at run time. slicc-kernel reads it to tell libc generations apart: an interrupted `clock_nanosleep` must get ENOTSUP on -17/-18 and EINTR on -19+ (which also fixes poll/select), and nothing in a binary told them apart before (r99, slicc-kernel#263). A program without the section is -21 or older.
  - It is a real custom section, written as top-level assembly (`.section .custom_section.slicc.libc`). `__attribute__((section(".custom_section.…")))` in C makes a data segment of that name, which wasm-ld drops.
  - It survives everything our recipes do after linking (checked on a static and a dynamic-main program): `wasm-opt` `-O3`/`-Oz` with `--strip-debug`/`--strip-producers`, `--strip`, `--strip-dwarf`, `--asyncify`, and `llvm-strip` with and without `--strip-all`. wabt's `wasm-strip` would remove it; no recipe uses it.
  - Side modules (`.so`) link no crt1 and carry no marker; the main program's marker is the one that counts.
  - `test/r22.mjs` reads it from the probe it links (`ctx.wasm`).
- **`__homescoop_itimer_real_left` is static.** `getitimer()` moved from `getitimer.c` into `setitimer.c`, so the time-left helper no longer needs external linkage; `build-incremental.sh` deletes `getitimer.o` from every `libc.a` (after checking that the new `setitimer.o` defines what it did). A dynamic-main exports hidden symbols too: wasix-python 3.14.2-15 on -21 exports `__homescoop_itimer_real_left` next to `getitimer`/`setitimer`.

## -23: `ioctl.c` — Linux window-size request numbers (homescoop#250)

WASIX numbers `TIOCGWINSZ`/`TIOCSWINSZ` 0x101/0x102 (`__header_sys_ioctl.h`); Linux uses 0x5413/0x5414. Code that hard-codes the Linux number (common in Python libraries and ctypes snippets) fell through to `ioctl`'s default branch: EINVAL. -23 accepts both numbers for both requests, with the same per-fd behaviour (`slicc_tty.winsize`: the size on a terminal, ENOTTY on pipes and files, EBADF on a closed fd). `slicc_tty.h` defines them as `SLICC_LINUX_TIOCGWINSZ`/`SLICC_LINUX_TIOCSWINSZ`, so the public headers keep WASIX's values. `TCGETS`..`TCSETSF` were already Linux-numbered (-21). `ioctl.o` is still built by the -21 section of `build-incremental.sh`; `test/r23.c` checks both numbers on a pty, pipes, a file and a closed fd.

## -23: `fork.o`, `_Fork.o` in the PIC variants (homescoop#253)

Upstream wasix-libc v2025-09-02.1 compiles musl's `fork.c`, `_Fork.c` and `vfork.c` to empty objects under `#if !defined(__wasm_exception_handling__)`, in all four EH variants, because a WASIX fork is an asyncify unwind and rewind. The -14 full build (`build.sh`) put the asyncify tree's `fork.o`/`_Fork.o` back into `sysroot-eh` and `sysroot-exnref-eh`, but not into the PIC trees, since those objects are not position-independent. So a PIC program calling `fork()` did not link (`undefined symbol: fork`), and the dynamic wasix-python has no `os.fork`.

- **What -23 does.** `build-incremental.sh` compiles `fork.c` and `_Fork.c` from the libc tag with `-fPIC` and the musl internal headers, and replaces the empty members in `sysroot-ehpic` and `sysroot-exnref-ehpic`. It checks that the old members defined nothing, and that `fork`, `_Fork` and `_fork_internal` are defined afterwards. Nothing in them is EH-specific.
- **Asyncify.** As in the static trees, `fork()` works only in a program that `wasm-opt --asyncify` instrumented (`asyncify-imports@wasix_32v1.proc_fork`) on every frame between the entry point and `fork()`. slicc-kernel answers `proc_fork` ENOSYS in a program without the asyncify exports, so `fork()` returns -1 ENOSYS there.
- **Side modules.** After a `dlopen`, the child of a fork traps on its first call into the side module (`table index is out of bounds`): the kernel does not rebuild the child's dynamic-linking state yet (slicc-kernel#337). Side modules are not asyncified, so a fork with a side-module frame on the stack is not supported either.
- **vfork is unchanged.** EH `unistd.h` makes `vfork()` a setjmp macro (`__vfork_internal`, `proc_fork_env`), so there is no `vfork` symbol in any EH variant. Their `vfork.o` also defines `__vfork_restore`, which `_Exit` and the `exec*` family need, so it is not replaced.
- **Probe.** `test/r23fork.c` (`run-modes.mjs --probe r23fork`; the probe asyncified, `r23fork-sync` the same program without asyncify; `--variant ehpic` also builds `test/r23fork-side.c` as a side module).

## -24: `chown.c`, `../slicc_stat_owner.c` — file owners from slicc-kernel (K3)

slicc-kernel K3 (slicc-kernel#362, #368) stores an owner per path when `createKernel({ users })` is `'report'` or `'enforce'` and exposes these `slicc_fs` imports. Each returns 0 or a WASI errno:
- `path_chown(dirfd, path, len, uid, gid, flags)` and `fd_chown(fd, uid, gid)`: -1 keeps an id, flags 1 is no-follow (lchown);
- `path_owner(dirfd, path, len, flags, out)` and `fd_owner(fd, out)`: write u32 uid then u32 gid at `out`; flags 1 is lstat;
- `path_filestat_owner(dirfd, lookupflags, path, len, filestat, owner)` and `fd_filestat_owner(fd, filestat, owner)`: the WASI filestat and the owner in one call.

The members change as follows:

- **`chown.c` replaces `chown.o`, `fchown.o`, `lchown.o` and `fchownat.o`** (upstream: 0 for ids 0/-1, ENOSYS for anything else, nothing stored). `chown`/`lchown` resolve the path against the preopens as `chmod` does; `fchownat` takes `AT_FDCWD`, absolute paths and `AT_SYMLINK_NOFOLLOW`, and any other flag is EINVAL. The kernel enforces the rules (root sets anything; an owner may set its group to its egid or a supplementary group; EPERM otherwise; Linux's S_ISUID/S_ISGID clearing). With users `'off'` the kernel still validates (ENOENT/ENOTDIR, EBADF) and changes nothing. ENOSYS (a kernel without the imports) keeps upstream's answer.
- **`slicc_stat_owner.c`:** `fstat` calls `fd_filestat_owner(fd, filestat, owner)` and `fstatat`/`stat`/`lstat` `path_filestat_owner(dirfd, lookupflags, path, len, filestat, owner)`, drop-ins for `fd_filestat_get`/`path_filestat_get` (same filestat layout, same preview1 lookup flags: 1 follows a symlink) that also write u32 uid and u32 gid; those become `st_uid`/`st_gid`. The `slicc_fs` mode is read as before.
  - A kernel with `path_owner`/`fd_owner` but without the combined calls (ENOSYS) gets the WASI filestat plus `path_owner`/`fd_owner` (flags 1 is lstat there); the ENOSYS is remembered.
  - With users `'off'` the kernel answers ENOTSUP at once, and older kernels ENOSYS for every owner call: then the process makes no more owner calls and uses the plain WASI filestat with `getuid()`/`getgid()` (-15's view).
  - Devices are root's; pipes and sockets the caller's.
- **Cost** (`run-bench.mjs --probe bench-stat`, 2000 files in 100 directories, a git-status-like readdir+lstat walk, then stat and fstat, 20 interleaved rounds, medians, -24 against -23 on the Node entry): with the combined calls, `'enforce'` is +1.2% (walk), +3.8% (stat), +3.8% (fstat), the same as `'off'` (+1.4%, +3.5%, -0.2%) in the same session, i.e. noise. The two-call path (a kernel without the combined calls) costs +7% to +10%; kernels without any owner import are within noise.
- **Probe:** `test/r24.c` as root and as a kernel user, `R24_USERS=report|enforce|off`, and `--allow-absent` for a kernel without the imports.

### -24: `posix.c` — `linkat(AT_FDCWD, …)` passed the new path twice

`__wasilibc_link`, which `linkat` uses when both directory fds are `AT_FDCWD` or both paths are absolute, resolved both paths with `find_relpath`, which returns a pointer into one thread-local buffer. The second call overwrote the first, so the kernel's `path_link` got the new path as the old one too and answered ENOENT (found by the slicc-kernel 1.58.1 cert: `from="/mnt/t/q3", to="/mnt/t/q3"`). `link()` and `linkat` with a real directory fd on either side were right: `link()` already used `find_relpath_alt` for the old path, and the mixed forms resolve only one path. -24 uses `find_relpath_alt` for the old path in `__wasilibc_link` too. `test/r24link.c` links on a tmpfs mount (hard links need slicc-kernel >= 1.58.0 and a driver with `links`) with `link`, `linkat(AT_FDCWD, …)` relative and absolute, `AT_SYMLINK_FOLLOW`, and a directory fd on either side.

## -25: `faccessat.c` — access through slicc-kernel (K3(b)), `AT_EACCESS`, `linkat` flags

slicc-kernel 1.63.0 (K3(b2)) has `slicc_fs.path_access(dirfd, path, len, amode, flags)`: amode is `F_OK`/`R_OK`/`W_OK`/`X_OK`, flags 1 is no-follow and 2 is "effective ids". Under users `'enforce'` it applies Linux's permission rules (owner, group, other; search permission along the path, which `F_OK` checks too; root bypasses everything but `X_OK` on a file without any x bit). Under `'off'` and `'report'` it resolves the path; with owners on (`'report'` included) `X_OK` on a device is EACCES.

- **`faccessat.c` replaces cloudlibc's `faccessat.o`** (`__wasilibc_nocwd_faccessat`, which `access`, `faccessat` and the at-fdcwd paths all reach). It validates amode and flags (EINVAL), then asks `path_access`; ENOSYS (a kernel before 1.63.0) is remembered for the process, and the old check runs: `path_filestat_get` (now honouring `AT_SYMLINK_NOFOLLOW`) and the directory fd's WASI rights.
- **`AT_EACCESS` is 0x200** in `__header_fcntl.h` (Linux's value). wasi-libc defined it as 0, so it could not be told from a plain `faccessat`. Programs are linked statically against the libc from their own headers, so old binaries keep passing 0 (real ids), which is what they got before. `faccessat` also accepts `AT_SYMLINK_NOFOLLOW` now (upstream: EINVAL).
- **`eaccess`/`euidaccess`** are defined in the same object (`faccessat(AT_FDCWD, path, mode, AT_EACCESS)`) and declared in `unistd.h` under `_GNU_SOURCE` (wasi-libc hid them).
- **`at_fdcwd.c`: `linkat`** returns EINVAL for flags other than `AT_SYMLINK_FOLLOW` (0x2 in WASIX, 0x400 on Linux), as Linux does; it passed them on, and the kernel ignored them.
- **`open` rights:** cloudlibc's `openat` asks for base rights without `FD_WRITE` (and without the other write rights) for `O_RDONLY`, and slicc-kernel takes `FD_WRITE` as the write request, so no change is needed: under `'enforce'` a 0444 file opens `O_RDONLY` and is EACCES for `O_WRONLY`/`O_RDWR` (`test/r25.c`).
- **Probe:** `test/r25.c` as root (with a `seteuid(1000)` to tell `access` from `eaccess`) and as a kernel user, `R25_USERS=enforce|report|off`, and `--allow-absent` on a kernel without `path_access`.

## -26: an empty path is ENOENT (`chdir.c`, `posix.c`, `at_fdcwd.c`; homescoop#281)

Linux and POSIX give ENOENT for an empty pathname. Up to -25 libc's path resolution (`__wasilibc_find_relpath_alloc`, which -18's `chdir.c` defines) joined `""` to the cwd, so `open("")`, `stat("")`, `access("")`, `chmod("")`, `chown("")`, `opendir("")`, … acted on the current directory, and `mkdir("")`/`unlink("")` gave EEXIST/EISDIR. The kernel answered the `*at(dirfd, "")` forms for the directory itself until slicc-kernel 1.71.1 (slicc-kernel#404).

- **`chdir.c`:** `__wasilibc_find_relpath_alloc` returns -1 with ENOENT for `""`. Every path call that resolves through the cwd and the preopens goes through it (`posix.c`, `chown.c`, `chdir`, `realpath`).
- **`posix.c` / `at_fdcwd.c`:** `symlink("", x)` and `symlinkat("", …)` are ENOENT (an empty target), as on Linux.
- **`at_fdcwd.c`:** `fstatat(fd, "", st, AT_EMPTY_PATH)` (Linux's 0x1000; the WASIX headers do not define it) is `fstat(fd)`, and `fstatat(AT_FDCWD, "", st, AT_EMPTY_PATH)` is `stat(".")`, since the kernel now answers an empty path with ENOENT.
- No new archive members: `posix.o`, `at_fdcwd.o` (-16's section) and `chdir.o` (-18's) are rebuilt from the patched sources.
- **Probe:** `test/r26.c`: 23 calls on `""` (through the cwd, and `fstatat`/`openat`/`mkdirat` on a dirfd, which need slicc-kernel ≥ 1.71.1) are ENOENT; `AT_EMPTY_PATH` is `fstat`; `"."`, `"/"` and a relative name still work.

## -27: `utimens.c` (utimensat, futimens), `cputime.c` (clock, times, getrusage), `emulated_clock.c` (homescoop#294)

- **File times.** The shipped `utimensat.o` (`__wasilibc_nocwd_utimensat`) and `futimens.o` are cloudlibc's, and clang 21 compiles their `utimens_get_timestamps` inline helper so that the `times == NULL` branch and the second timespec's `UTIME_NOW`/`UTIME_OMIT` cases are gone (seen by decompiling the shipped objects and a fresh `-O2` build of the same source). So:
  - NULL read the timespecs at address 0 and sent `ATIM|MTIM` with 0/0: the file got 1970 (static), or -1 without errno (PIC);
  - `times[1]` NOW/OMIT failed the range check and returned -1 **without setting errno**;
  - `utime`/`utimes` (posix.c) reach the same function.
  `utimens.c` is a plain rewrite of the same logic: NULL → `ATIM_NOW|MTIM_NOW`; UTIME_NOW → the `_NOW` flag; UTIME_OMIT → the flag left unset; anything else must be a valid timespec (EINVAL otherwise, with errno set). It replaces `utimensat.o` and `futimens.o`. Found by slicc-kernel's fs lane (xcuw) tracing every import of slicc-kernel#457's probe.
- **CPU times.** WASIX's `times()` put the wall clock's seconds and microseconds into `tms_stime`/`tms_utime` (and copied them into the children's fields) and returned nanoseconds; `getrusage(RUSAGE_SELF)` reported the monotonic clock in both `ru_utime` and `ru_stime` (with `tv_usec` off by 10^6); musl's `clock()` returned microseconds where `CLOCKS_PER_SEC` is 10^9; and `libwasi-emulated-process-clocks.a`'s `clock`/`__clock` (which every wasixcc program links, and wins over libc's in a static link) counted the wall time since the program started. `cputime.c` replaces `clock.o`, `times.o` and `getrusage.o`: all three read `CLOCK_PROCESS_CPUTIME_ID` (slicc-kernel ≥ 1.62, #399). `clock()` is nanoseconds (`CLOCKS_PER_SEC`), `times()` ticks of 1/100 s (`sysconf(_SC_CLK_TCK)`) and returns the monotonic time in ticks, `getrusage(RUSAGE_SELF)` fills `ru_utime`; system and children's times are 0 (the kernel exposes none yet), `RUSAGE_CHILDREN` is all 0, any other `who` EINVAL. `emulated_clock.c` makes the emulated library's `__clock`/`clock` the process CPU time too.
- **Probe:** `test/r27.c`: 16 file-time cases checked with `stat` (mtime; slicc-kernel reports atime as the mtime), and a 0.5 s busy loop and a 0.4 s sleep whose `clock()`, `times()` and `getrusage()` deltas must match `clock_gettime(CLOCK_PROCESS_CPUTIME_ID)` within 0.05 s, the loop 0.45-0.8 s. That the sleep adds no CPU time is the kernel's to keep: slicc-kernel ≥ 1.77.0 (#468) counts only the time the thread runs; older kernels count sleeps, and `R27_SLEEP_IS_CPU=1` skips that check on them.

## -28: `sigmask.c` (pthread_sigmask, sigpending; slicc-kernel #460)

- **Up to -27:** WASIX's `pthread_sigmask` (musl `src/thread/pthread_sigmask.c`, WASI branch) returned 0 and did nothing: no mask kept, `*old` not written, no check of `how`. `sigprocmask` calls it. `sigpending` (`src/signal/sigpending.c`) returned `EINVAL` as its value. The host delivered every signal at once.
- **`sigmask.c`** replaces `pthread_sigmask.o` and `sigpending.o` (upstream `sigprocmask.o` stays):
  - `pthread_sigmask(how, set, old)` calls the import `slicc.sigmask_set(how, set_lo, set_hi, old_ptr) → errno`, agreed with slicc-kernel's signals lane (df8, slicc-kernel #460). `how` is musl's `SIG_BLOCK` 0 / `SIG_UNBLOCK` 1 / `SIG_SETMASK` 2. The set is the first 64 bits of `sigset_t` (bit `sig-1`) split into two u32s, with `SIGKILL`, `SIGSTOP` and musl's internal 32-34 cleared. `old_ptr` always points at a u64 that receives the thread's previous mask. A NULL `set` is a query: `SIG_BLOCK` with an empty set. A bad `how` with a set is EINVAL.
  - The mask is per thread in the kernel, which holds a blocked signal as pending and delivers it, once unblocked, before `sigmask_set` returns.
  - `sigpending(set)` calls `slicc.sigpending_get(ptr) → errno` (a u64 at `ptr`), errors as -1 with errno.
  - The libc keeps a copy in the thread-local `__slicc_sigmask`, set from the kernel's answer each call. On a kernel without the imports (ENOSYS) the copy is the mask: old masks read back right and the copy survives `fork`, but signals are still delivered at once and `sigpending` gives the empty set.
- **Waiting with a mask (`sigmask.c`, `pselect.c`, `sigaction.c`).** Up to -27 `pselect` ignored its `sigmask`, `sigsuspend` returned the value EINVAL, and there was no `ppoll`. Once masks are real, a program that blocks signals and lets only the wait unblock them would never see them: gnupg's daemons (gpg-agent, dirmngr, scdaemon, keyboxd: `npth_sigev_*` blocks HUP/INT/TERM/USR1/USR2 for good and waits in `npth_pselect(…, npth_sigev_sigmask())`), and openssh's ssh, ssh-agent and sshd (block, then `ppoll(…, &osigset)`, which our openssh build emulates with `pselect`).
  - `pselect` with a `sigmask`, the new `ppoll`, and `sigsuspend` call `slicc.sigmask_poll(set_lo, set_hi, in_ptr, out_ptr, nsubscriptions, nevents_ptr) → errno`. The kernel swaps the thread's mask and polls in one call, so a signal can't slip in between: a pending signal that the mask unblocks is delivered at once (EINTR, no poll), one that arrives during the wait interrupts it, and the old mask is back on return. `nsubscriptions` 0 waits for a signal (`sigsuspend`; `pselect`/`ppoll` with nothing to wait for and a mask).
  - Without the import (ENOSYS) the libc swaps the mask with `pthread_sigmask` around the poll (`sigaction.c`'s `__wasm_signal` counts handler runs, so a signal delivered by the swap ends the wait at once), and `sigsuspend` waits in 50 ms polls until a handler has run.
  - `sigtimedwait` and `sigwaitinfo` return -1 with ENOSYS and `sigwait` returns ENOSYS. Up to -27 the first two returned the value 22 without errno, so `sigwait` returned 0 with a signal number from an uninitialised `siginfo_t`. A real `sigwait` needs a kernel call that takes a pending signal without running its handler (slicc-kernel #520).
  - `sigmask.c` also replaces `sigsuspend.o`, `sigtimedwait.o`, `sigwaitinfo.o` and `sigwait.o`, and adds `ppoll`.
- **Probe:** `test/r28.c` (asyncified for `fork`).
  - Block `SIGUSR1`, `kill(getpid())`: the handler does not run and `sigpending` shows it; unblock: it has run when `sigprocmask` returns.
  - `SIG_SETMASK` with `SIGKILL`/`SIGSTOP`/`SIGUSR2` keeps only `SIGUSR2`; the old masks of `SIG_BLOCK` and `SIG_SETMASK` are right; a bad `how` is EINVAL.
  - A thread blocking `SIGUSR1` and sent it with `pthread_kill` keeps it pending for itself (main's `sigpending` is empty) and runs the handler on unblock.
  - A forked child and the program it `exec`s keep the mask.
  - The probe asks the import directly whether the kernel has it, and checks the libc-only behaviour when it does not; `R28_KERNEL_MASK=1` requires the kernel's.
- **Probe:** `test/r28w.c` (asyncified): a pending blocked SIGUSR2 makes `pselect(…, &empty)` return EINTR at once with the handler run and SIGUSR2 still blocked after; `sigsuspend(&empty)` wakes when a child sends SIGUSR1; gpg-agent's pattern (HUP/TERM/INT blocked, `pselect` on a pipe for 10 s with the old mask) and ssh's (`ppoll(…, &osigset)`) get the signal within 3 s; `ppoll` reports a readable pipe; `sigtimedwait`/`sigwaitinfo`/`sigwait` are ENOSYS. `R28_KERNEL_MASK=1` requires `slicc.sigmask_poll`. The window between the mask swap and the wait is the kernel's to test (slicc-kernel's test hook).


## -29: `poll.c`, `sigmask.c`'s `ppoll`, `epoll.c` (homescoop#394, #443)

- **`poll.c`** replaces cloudlibc's `poll.o` (wasix-libc `v2025-09-02.1` `libc-bottom-half/cloudlibc/src/libc/poll/poll.c`, BSD-2-Clause, licence in the package's `LICENSE`), and `sigmask.c`'s `ppoll` (-28, which copied it) changes the same way:
  - **Up to -28** an entry with a valid fd whose `events` has neither `POLLRDNORM` (`POLLIN`) nor `POLLWRNORM` (`POLLOUT`) failed the whole call with ENOSYS, because cloudlibc decomposes entries into WASI read/write subscriptions and can't see `POLLERR`/`POLLHUP`/`POLLNVAL` otherwise. Linux takes such an entry (OpenSSH's client loop passes `events` 0 for idle channels; #386 builds OpenSSH's own `ppoll` to get around it).
  - **Now** the entry gets no subscription. Its fd is checked with `fd_fdstat_get`: a bad one is `POLLNVAL`, and then the call polls the rest once without waiting, as Linux returns at once for a ready entry. Otherwise its `revents` stays 0 (no `POLLHUP`/`POLLERR` for it).
  - A call whose entries are all of this kind, with no timeout, waits until a signal handler runs (EINTR), as on Linux; up to -28 it was ENOSYS, and `poll(NULL, 0, -1)` / `ppoll(NULL, 0, NULL, NULL)` was ENOTSUP. `poll` waits in 50 ms polls of the clock, counting handler runs like -28's `sigsuspend` fallback.
- **`epoll.c`** replaces `epoll.o` (wasix-libc's `libc-top-half/musl/src/linux/epoll.c`, a WASIX addition):
  - `epoll_ctl` maps Linux's `EPOLL_CTL_ADD` 1 / `EPOLL_CTL_DEL` 2 / `EPOLL_CTL_MOD` 3 (the header's numbers) to WASIX's `__WASI_EPOLL_CTL_ADD` 0 / `MOD` 1 / `DEL` 2; any other op is EINVAL. A NULL event for ADD/MOD is EFAULT. Errors are -1 with `errno`. Up to -28 the op went through untranslated and the errno was the return value.
  - `epoll_wait`/`epoll_pwait` copy the whole `data` back from `data2`, where `epoll_ctl` stores `data.u64`. Up to -28 they picked `ptr`, then `fd` (the registered fd), then `data1`, so a value whose low 32 bits are 0 came back as the fd. `maxevents` above 64 is honoured (a heap buffer; the kernel caps it at 4096), and 0 or less is EINVAL. Up to -28 it was cut to 64.
  - `epoll_pwait` with a mask swaps it in with `pthread_sigmask` around the wait and returns EINTR at once if that ran a handler. The kernel has no masked epoll wait, so a signal that arrives between the swap and the wait is handled but doesn't end it.
  - `epoll_create1` honours `EPOLL_CLOEXEC` (`fcntl(F_SETFD)`) and rejects other flags; `epoll_create(size)` with `size` ≤ 0 is EINVAL, as on Linux.
  - slicc-kernel ≥ 1.95.0 (slicc-kernel#683) has WASIX epoll. It also accepts -28's numbering: its op 1 adds an unregistered fd and modifies a registered one, so `EPOLL_CTL_MOD` of an unregistered fd adds it there instead of ENOENT until slicc-kernel#684 drops that.
- **Probe:** `test/r29.c` (asyncified for `fork`):
  - `poll` and `ppoll` with a readable pipe (`POLLIN`), an idle pipe with `events` 0 and with `POLLPRI`, and fd -1: 1, only the first ready; two `events` 0 entries with a 200 ms timeout wait it out and return 0; a closed fd with `events` 0 next to an idle pipe: 1 and `POLLNVAL` at once (of 5 s); an entry with only bit 0x4: 0.
  - epoll (when the kernel has it; `R29_EPOLL=1` requires it): `EPOLL_CLOEXEC` set; ADD, ADD again EEXIST, a readable pipe reported with `data.u64` 0x100000000, MOD to `data.u64` 0 reported as 0, DEL, DEL again ENOENT, op 7 EINVAL, a pipe as the epoll fd EINVAL for ctl and wait, an idle wait 0; 70 readable pipes in one `epoll_wait(…, 100, …)`, all 70 distinct. With kernel masks: SIGUSR1 blocked and pending, `epoll_pwait(…, 3000, &empty)` is EINTR at once with the handler run and SIGUSR1 blocked again after.
  - slicc-kernel 1.93.0's signal fixes (slicc-kernel#596), with kernel masks on ≥ 1.93.0: signal 40 blocked in main is blocked in a new thread, in a forked child and in the program it `exec`s; `r29 bothterm` (main and a thread block SIGTERM, main `pthread_kill`s the thread, the thread unblocks) ends by SIGTERM, so bash prints "Terminated" and `$?` is 143. A fork from a non-main thread doesn't run the child's code on these kernels (slicc-kernel#520), so "a fork takes the forking thread's mask" is covered only from the main thread (r28).

## -30: `sem.c`, named semaphores through slicc-kernel (homescoop#486, slicc-kernel#717)

- **Up to -29**, musl's `sem_open` opened `/dev/shm/sem.<name>` and mapped it `MAP_SHARED`. In slicc-kernel each process has its own wasm memory, so the mapping isn't shared and a named semaphore can't synchronise processes. The kernel's `/dev/shm` also didn't keep files (slicc-kernel#716), so `sem_open` failed with ENOENT. CPython's `multiprocessing` locks are named semaphores.
- **`sem.c`** replaces `sem_open.o` (with `sem_close`), `sem_unlink.o`, `sem_wait.o`, `sem_trywait.o`, `sem_timedwait.o`, `sem_post.o`, `sem_getvalue.o`, `sem_init.o` and `sem_destroy.o`. It `#include`s those musl sources under `__musl_*` names, including `__shm_mapname` (so there's no clash with `shm_open.o`), and dispatches:
  - **A named semaphore** is a malloc'd `sem_t` with `__val[3]` = 0x5c1cc5e3 and `__val[0]` = the kernel handle. `sem_init` clears `__val[3]`, so an unnamed one never matches. Tagged ones go to the imports from slicc-kernel#718 (README "Named semaphores"):
    - `slicc.sem_open(name_ptr, name_len, oflag, mode, value, handle_out)`, with oflag kernel bits 1 = O_CREAT, 2 = O_EXCL and mode `& 0777`;
    - `sem_close(handle)`, `sem_unlink(name_ptr, name_len)` and `sem_post(handle)`;
    - `sem_wait(handle, how, clock, deadline_ns)`: how 0 blocks, 1 tries, 2 waits until an absolute CLOCK_REALTIME deadline. A negative `tv_sec` is a deadline of 0; a bad `tv_nsec` is EINVAL;
    - `sem_getvalue(handle, value_out)`.

    Each returns a WASI errno, which the libc turns into -1 and `errno`.
  - **Repeat opens:** a table of 256 entries (handle, `sem_t *`, count). A second `sem_open` that gets the same handle back returns the same pointer, and `sem_close` frees the `sem_t` when its count reaches 0. The table lives in program memory, so it follows `fork` (the kernel copies the handles) and is fresh after `exec` (the kernel drops them).
  - **Names** pass through unchanged; the kernel checks them with musl's `__shm_mapname` rules.
  - **`ENOSYS`** from `slicc.sem_open`/`sem_unlink` (an older kernel) falls back to musl's file-based code.
  - **Unnamed** semaphores use musl's futex code, unchanged.
- **Probe:** `test/r30.c` (asyncified for `fork`), as in the checklist. `R30_SEM=1` requires the kernel's imports.

## -30: `fcntl.c` record locks, musl `lockf.c` (homescoop#407, slicc-kernel#722)

- **Headers:** `__header_fcntl.h` gets `F_GETLK (12)`, `F_SETLK (13)`, `F_SETLKW (14)` (musl's 64-bit numbers, the ABI's) and `F_RDLCK (0)`/`F_WRLCK (1)`/`F_UNLCK (2)`. `unistd.h` declares `lockf` (and `lockf64`) outside the "WASI has no POSIX file locking" guard.
- **`fcntl.c`** (the -15 F_SETFD fix) handles the three commands. It checks `l_type`, then calls `slicc.fcntl_lock(fd, cmd, flock_ptr) → WASI errno` with the struct as the program gave it; the kernel resolves `l_whence`. `_Static_assert`s pin the cmd, `l_type` and `SEEK_*` numbers and the `struct flock` layout to the ABI on #722. On ENOSYS it checks the fd (EBADF) and answers locally: granted, with F_GETLK giving `F_UNLCK`. `build-incremental.sh` now compiles it (static and PIC) and replaces `fcntl.o`.
- **`lockf.o`** is musl's `src/misc/lockf.c`, over `fcntl`, so it reaches the kernel too.
- **Probe:** `test/r30lock.c` (asyncified for `fork`). `R30_LOCK=1` requires the kernel's import.

## -31: `common/net.h`, `poll.c`, `sem.c` (homescoop#515, #464, #500)

- **`common/net.h`** is wasix-libc's `libc-bottom-half/cloudlibc/src/common/net.h` (v2025-09-02.1, BSD-2-Clause) with two fixes. `build-incremental.sh` recompiles `getsockname`, `getpeername`, `accept`, `recvfrom`, `recvmsg`, `bind`, `connect`, `sendto` and `sendmsg` from wasix-libc's sources with `-I patches` ahead, so `<common/net.h>` is this copy, and replaces their members.
  - **`wasi_to_sockaddr`, AF_UNIX:** upstream filled a local `sockaddr_un`, set `*addrlen` and never copied it into `addr`, which the function had zeroed (family 0, empty path). Now it zero-fills, copies up to 107 path bytes, and copies `MIN(len, *addrlen)` bytes out. The length is `offsetof(sun_path) + strlen + 1`, or `sizeof(sa_family_t)` for an unnamed socket, as Linux gives.
  - **`sockaddr_to_wasi`, AF_UNIX:** upstream took the whole length after `sun_path` as the path and refused more than 107 bytes, so `bind(…, sizeof(struct sockaddr_un))` failed. Now the path ends at its NUL within the given length. Errors are EINVAL (bad length) or EAFNOSUPPORT (another family), not -1, which the callers stored in errno.
- **`poll.c`** now holds both `poll` and `ppoll` (moved out of `sigmask.c`) over one core.
  - An entry with no read/write interest is subscribed for reading (or for writing, if the fd has no read right), with a tag in the userdata. Its event reports only `POLLHUP` (a hangup on read) or `POLLERR` (a write end whose reader is gone), and `POLLNVAL`/`POLLERR` for errors. Plain readiness reports nothing.
  - If that's the only thing that woke the call, the next wait leaves those entries out for at most 50 ms (the monotonic clock, never past the deadline), then re-checks them. So a hangup that comes later in the call is still reported, within about 50 ms, at the cost of one wakeup per 50 ms while such an entry stays ready.
- **`sem.c`:** the named-semaphore table grows (realloc, from 16) instead of stopping at 256.
- **Probe `test/r31.c`:** AF_UNIX addresses (bind/listen/connect/accept, getsockname/getpeername of both ends, a short buffer), events-0 hangup and POLLERR for `poll` and `ppoll`, and 1000 named semaphores.

## -32: `epoll.c`, `sigmask.c`, `sigaction.c` (homescoop#466, #520, #740)

- **`epoll.c`:** `epoll_pwait` with a mask calls `slicc.sigmask_epoll_wait(set_lo, set_hi, epfd, events, maxevents, timeout_ns, nevents)` (slicc-kernel#783). The set drops SIGKILL, SIGSTOP and musl's 32-34, as `pthread_sigmask` does. The first ENOSYS switches the process to -31's swap path for good.
- **`sigmask.c`:** `sigtimedwait` calls `slicc.sigwait(set_lo, set_hi, timeout_ns, sig_ptr)` (slicc-kernel#786, #801):
  - a NULL timeout is all bits set (forever), and `{0, 0}` is 0;
  - `tv_sec < 0` or `tv_nsec` outside 0..999999999 is EINVAL;
  - EINTR (a handled signal outside the set) is retried with the time left, as musl's `sigtimedwait` does;
  - EAGAIN at the timeout, and ENOSYS on an older kernel, come back as -1 with errno.
  `sigwaitinfo` is `sigtimedwait` with no timeout. `sigwait` returns the error number, and leaves errno alone.
- **`sigaction.c`:** the first `sigaction` call in a process (`signal`, `sigset` and `bsd_signal` go through it) reads `slicc.sigaction_inherited(ign_ptr)` once (slicc-kernel#841). It sets SIG_IGN for each set bit (signal n = bit n-1, never SIGKILL, SIGSTOP or 32-34) whose entry is still SIG_DFL. ENOSYS keeps the defaults.
  - The libc's table is read only through `sigaction`, so this matches seeding it before constructors, with no constructor-order dependency.
  - The kernel already applies the inherited ignores itself.
- **Probe `test/r32.c`** (asyncified; `R32_KERNEL=1` requires the three imports):
  - **epoll:** 200 rounds of a SIGUSR1 sent by a thread at a random 0-3 ms into `epoll_pwait(…, 2000, &empty)` with SIGUSR1 blocked outside. Every round is EINTR at once, none waits out 2 s, and SIGUSR1 is blocked after. A ready fd gives its event.
  - **sigwait:** `sigwait`/`sigwaitinfo` take a pending blocked signal without its handler, with `si_code` SI_USER. `sigtimedwait` gives EAGAIN on time at 200 ms, at once for `{0,0}`, and EINVAL for `tv_nsec` 1e9. A handled SIGALRM 200 ms into a 600 ms wait runs and the wait goes on to EAGAIN at 600 ms. Another thread's `kill(getpid())` is taken.
  - **SIGCHLD:** a child is a zombie by default, reaped (ECHILD) under `SA_NOCLDWAIT`, and a zombie again after SIG_DFL.
  - **Inherited:** under bash `trap '' PIPE USR2 CHLD`, `exec r32 inherit` reads SIG_IGN for PIPE, USR2 and CHLD and SIG_DFL for TERM, the inherited CHLD ignore reaps, and a handler installed over it runs.
  - **On a kernel without the imports:** the -31 behaviour, line by line.
- **`test/r28w.c`:** skips its three ENOSYS sigwait lines on a kernel with `slicc.sigwait`, since a real `sigwaitinfo` of an empty-handed set would wait forever. Those lines are r32's now.

## -33: `proc_raise_interval2.c` (homescoop#943)

- **What it is:** `__wasi_proc_raise_interval2`, the public wrapper for `wasix_32v1.proc_raise_interval2`, written in the style of wasix-libc's generated `__wasixlibc_real.c`, plus its `api_wasix.h` declaration.
- **Where it goes:** `sysroot-ehpic` and `sysroot-exnref-ehpic` only, the two trees where -32 had it, from wasix-python's setitimer libc patch in the -14 base.
- **Why:** upstream v2026-07-03.1 has neither. libc's own setitimer doesn't need it, since it imports the call privately (`setitimer.c`), but wasix-python's build checks for it.
- **Test:** `test/globals.mjs` fails on any defined global, or any non-C++ header, that a candidate drops against npm -32.

## -34: `sigmask.c`, `sigaction.c`, `flock.c`, `poll.c` (homescoop#770, #629, #559; slicc-kernel#892, #893)

- **`sigmask.c`:** `sigtimedwait` (so `sigwaitinfo`) calls `slicc.sigwait_info(set_lo, set_hi, timeout_ns, info_ptr)` (slicc-kernel#911, 1.114.0) with `struct { u32 size; i32 signo, code, pid; u32 uid; i32 status; }`, `size` 24 in and the filled size out. `siginfo_t` gets `si_code` (SI_USER, SI_TKILL, CLD_*), `si_pid`, `si_uid` and, for SIGCHLD, `si_status`, each only if the kernel filled it. The first ENOSYS is remembered, and the -32 path (`slicc.sigwait`, SI_USER with pid and uid 0) runs from then on. `__slicc_fill_siginfo` is shared with `sigaction.c`.
- **`sigaction.c`:** an `SA_SIGINFO` handler is called as `sa_sigaction(sig, &si, ctx)`. Up to -33 `__wasm_signal` called it through the one-argument `sa_handler` type: wasm's `call_indirect` refuses a mismatched type, and the handler never ran. `si` comes from `slicc.siginfo_take(sig, info_ptr)`, the sender of the instance just delivered. ENOENT (none recorded) or ENOSYS gives SI_USER with pid and uid 0. WASIX has no `ucontext_t`, so `ctx` points at 256 zero bytes.
- **`flock.c`** (new member; `<sys/file.h>` declared `flock` but libc had no definition) calls `slicc.flock(fd, op)` (slicc-kernel#893, 1.117.0): locks per open file description on any descriptor, EWOULDBLOCK for a `LOCK_NB` conflict, EINTR when a handled signal ends a wait. With `SA_RESTART` the kernel resumes the wait itself (slicc-kernel#931, 1.117.3), so there is no EINTR loop in libc. On ENOSYS (remembered), `flock` is a whole-file `fcntl` lock (`F_SETLK`/`F_SETLKW`, EACCES as EWOULDBLOCK): per process, EBADF for `LOCK_EX` on a read-only descriptor or on a pipe.
- **`poll.c`:** an entry asking for `POLLOUT` on a pipe or FIFO write end whose readers are gone reports `POLLOUT|POLLERR`, as Linux's `pipe_poll` does (#629). It reported `POLLHUP`, which is the read end's. A socket keeps `POLLHUP`. An events-0 read end gets only `POLLHUP` from a hangup, never `POLLIN`.
- **Probe `test/r33.c`** (asyncified; `R33_KERNEL=1` requires the imports, slicc-kernel ≥ 1.117.3):
  - **siginfo:** a forked child's `kill(getppid(), SIGUSR1)` through `sigwaitinfo` is SI_USER with the child's pid and our uid. Its exit through `sigtimedwait` is CLD_EXITED, status 7, with its pid. `pthread_kill` to a thread in `sigwaitinfo` is SI_TKILL with our pid.
  - **SA_SIGINFO:** a handler runs for a child's `kill` (SI_USER, the child's pid, non-NULL context) and for `raise` (our pid).
  - **flock:** on a pipe the other end conflicts, and `LOCK_UN` frees it. `LOCK_EX` on a read-only descriptor excludes another open of the file, and `LOCK_SH|LOCK_NB` there too, while a `dup` and a forked child's inherited descriptor share it. EBADF, EINVAL. With a holder in a child, a handled SIGALRM ends a blocking `LOCK_EX` with EINTR, and under `SA_RESTART` the wait goes on until the holder leaves.
  - **poll/ppoll:** `POLLOUT|POLLERR` for a write end without readers. An events-0 readable read end reports `POLLHUP` within 1 s when a forked writer exits 200 ms in (#559; -31's 50 ms re-check, now with fork as the issue asked).
  - **On a kernel without the imports:** sigwait* as -32 there, SA_SIGINFO with SI_USER and pid 0, and flock's fcntl fallback, line by line.
- **`mkfifo.c`** (new member, #878): `mkfifo`, `mkfifoat`, `mknod` and `mknodat` call `slicc_fs.path_mkfifo(dirfd, path, len, mode & 07777)` (slicc-kernel#957, 1.120.0).
  - The kernel applies the umask, answers EEXIST for any existing name (a dangling link too), and doesn't follow the last component.
  - Paths resolve against the preopens, as `chown` does.
  - `mknod` with S_IFIFO is `mkfifo`. S_IFREG (or no type) creates an empty file with `O_CREAT|O_EXCL`. S_IFCHR, S_IFBLK and S_IFSOCK give EPERM, as for an unprivileged Linux process.
  - ENOSYS (an older kernel) comes back as -1 ENOSYS.
  - `<sys/stat.h>` declares the four (wasi-libc hid them).
- **Probe `test/r34.c`** (`R34_KERNEL=1`, slicc-kernel ≥ 1.120.0): FIFO creation, the umask, EEXIST (also over a dangling link), ENOENT, `mkfifoat` with a dirfd and with AT_FDCWD, each `mknod` type, and a forked writer and a reader meeting through the FIFO. On the cert kernel: ENOSYS.
- **Not changed until -52:** `pthread_kill` of the main thread went through `kill(getpid())` (the placeholder tid), so it arrived as SI_USER, not SI_TKILL.

## -35: `sigaction.c` — sa_mask and SA_NODEFER (slicc-kernel#975)

- **The gap:** `slicc.sigaction_set` carries no mask, and up to -34 `__wasm_signal` called handlers with the thread's mask unchanged. So `sa_mask` was never applied, and a handler's own signal could nest even without `SA_NODEFER`.
- **The fix:** `__wasm_signal` now blocks `sa_mask` and, unless `SA_NODEFER`, the signal itself, through `pthread_sigmask(SIG_BLOCK)` (`slicc.sigmask_set`) before it calls the handler. It restores the old mask with `SIG_SETMASK` when the handler returns.
  - A signal blocked this way stays pending, and the kernel delivers it at the restore (lowest number first).
  - With `SA_NODEFER` and an empty `sa_mask`, there's no call.
  - On a kernel without `slicc.sigmask_set`, `pthread_sigmask` only updates libc's own copy, so nothing is masked, as before.
- **Probe `test/r35.c`:**
  - **sa_mask:** a SIGUSR1 handler with SIGUSR2 in `sa_mask` raises SIGUSR2 and SIGUSR1. Neither runs inside it (depth 1); both run after it returns (order `<><>2`), and no mask is left behind.
  - **SA_NODEFER:** the nested SIGUSR1 runs at once (depth 2), while SIGUSR2 still waits.

## -36: `sigmask.c`/`epoll.c` (#949), `uname.c` (#1050), `poll.c` (#975)

- **#949, a ready fd wins over a pending signal:**
  - **The problem:** with an fd ready at entry and a pending signal that the call's temporary mask unblocks, Linux returns the ready count and leaves the signal pending, restoring the old mask unless the wait ends with EINTR. slicc-kernel's masked waits (`slicc.sigmask_poll`, `slicc.sigmask_epoll_wait`) deliver the signal first, so the call returned -1 EINTR.
  - **The fix:** `__slicc_poll_masked`, which serves `ppoll`, `pselect` and masked `poll_core`, first polls the same subscriptions without waiting, under the current mask, with clock subscriptions set to "now". If an fd is ready it returns those events and the masked wait never runs. `epoll_pwait` does the same with `epoll_wait(…, 0)`.
- **#1050, `uname.c`:** replaces `uname.o`, whose nodename was a fixed `wasmer.sh`, so `gethostname()` named Wasmer's site. The nodename was `HOSTNAME` (slicc-kernel sets it to its node name on every start), or `slicc` without it; -42 reads `/etc/hostname` first (below).
  - The nodename is now `HOSTNAME`, which slicc-kernel sets to its node name on every program start, or `slicc` when it's unset, too long or holds a `/`.
  - The other fields keep upstream's placeholders.
- **#975, `poll.c`:**
  - **Write-only descriptors:** `POLLIN` on a descriptor not open for reading (a pipe's write end) asks nothing, as on Linux, so `POLLIN|POLLOUT` on a reader-less write end gives `POLLOUT|POLLERR` instead of `POLLIN|POLLHUP|POLLERR`.
  - **Sockets:** a socket whose peer is gone gives `POLLOUT|POLLHUP` for `POLLOUT`; it was `POLLHUP`, because the POLLHUP rule hid `POLLWRNORM`. That rule now applies only to non-sockets.
  - **Still open:** an empty read end whose writers are gone still gives `POLLIN|POLLHUP` (Linux: `POLLHUP`). The kernel's read event doesn't say the pipe is empty, so this stays known.
- **Probe `test/r36.c`** covers all three, in five variants, on the cert kernel and on 1.124.8.
- **#1057:** `test/r35.mjs` accepts both `<><>2` and `<>2<>`, the orders in which the two signals a handler held back arrive after it returns. POSIX leaves the order open, and slicc-kernel#974 changed it.
- **#950:** `share/wasm32-wasi/{defined-symbols.txt,undefined-symbols.txt,predefined-macros.txt,include-all.c}`, wasi-libc's ABI check files, aren't shipped since -33. `build-source.sh` runs upstream's build with `CHECK_SYMBOLS=no`, and nothing in homescoop or wasixcc reads them.
- **#1059, `sigjmp.c`, EH trees:**
  - **The cause** (found by ev53): LLVM's wasm setjmp/longjmp lowering rewrites only `setjmp` call sites. So a `sigsetjmp()` call, an ordinary libc function here, never got its `__c_longjmp` catch, and every `siglongjmp` escaped to the host as `[object WebAssembly.Exception]`, exit 70, with or without a signal. The kernel already passes a handler's longjmp through (slicc-kernel#1023).
  - **The fix:** `<setjmp.h>` makes `sigsetjmp(env, save)` the macro `__homescoop_sigsetjmp_save(env, save) + setjmp(env)`. That records `__fl` and the mask in `__ss`; `__wasm_setjmp`'s state fits in `__jb`. `siglongjmp` (replacing `siglongjmp.o`) restores that mask with `pthread_sigmask` when it was saved, then longjmps.
  - **Probe `test/r37.c`:**
    - a plain `sigsetjmp`/`siglongjmp`;
    - a mask restored by `siglongjmp`;
    - a jump out of a SIGUSR1 handler that has SIGUSR2 in `sa_mask`: savemask 1 leaves nothing blocked, while savemask 0 keeps the handler's mask, as on Linux.
    - It runs in the four EH trees; the asyncify tree has no `sigsetjmp`.

## -37: Linux's file-type bits (`build-source.sh`, #1015) and device modes (`../slicc_stat_owner.c`, #1112)

- **Linux's values in `__mode_t.h`:** `build-source.sh` rewrites wasi-libc's `libc-bottom-half/headers/public/__mode_t.h` before upstream's build, so every libc object (and libc++, which uses `st_mode`) is built with them:

| constant | wasi-libc | -37 (Linux/musl) |
| --- | --- | --- |
| `S_IFMT` | 0160000 (the OR of the types) | 0170000 |
| `S_IFIFO` | 0140000 | 0010000 |
| `S_IFSOCK` | 0160000 | 0140000 |

  The others (`S_IFLNK` 0120000, `S_IFREG` 0100000, `S_IFBLK` 0060000, `S_IFDIR` 0040000, `S_IFCHR` 0020000) were already Linux's. wasi-libc's FIFO value is Linux's socket value, so mixing the two made a FIFO read as a socket.
  - **What this fixes:** archives (tar/cpio headers), `stat -c %f`-style output and scripts comparing against Linux literals now get Linux's bits.
  - **Compatibility:** a program or side module built on -36 or older keeps the old values until it rebuilds, so the default moves with a rebuild wave.
- **`slicc_stat_owner.c`:** `apply_slicc_mode`'s Linux-to-libc mapping is now the identity. It stays explicit.
  - **#1112:** slicc-kernel's device nodes have no slicc_fs mode (`path_mode` ENOENT, `fd_mode` EBADF for `/dev/null`, `/dev/zero`), so their `st_mode` was the type alone, 020000. A character device that gets no mode from the kernel now gets Linux's 0666.
- **Probe `test/r38.c`:**
  - prints each `S_IF*` constant;
  - stats a regular file, a directory, a symlink (lstat), a pipe, a socketpair end, `/dev/null` and `/dev/zero` (by path and by descriptor);
  - each comes back with Linux's type bits, and the devices as 020666, matching coreutils' `stat -c %f` (21b6).
- **`test/fifo.mjs`** expects the new type bits.

## -38: `poll.c`, empty pipe read ends (#1133)

- **The change:** an `FD_READ` hangup on a pipe or FIFO (slicc_fs `fd_mode` says `S_IFIFO`) with `nbytes` 0 gives `POLLHUP` alone, as on Linux.
- **The kernel half:** slicc-kernel 1.125.0 (#1054) reports `nbytes` as the bytes a read gets at once, 0 when empty. Older kernels report 1, so `POLLIN|POLLHUP` stays there.
- **Unchanged:** stream sockets at EOF keep `POLLIN|POLLHUP`, and a non-hangup event never loses `POLLIN`, so a `SHUT_WR` half-close still wakes the reader.
- **Tests:** `test/r36.c` adds those socket rows. r36 and r38 also run on 1.125.0, whose `path_mode`/`fd_mode` answer for `/dev` nodes (slicc-kernel#1039).

## `dlmalloc-memory-view.patch` — refresh the thread's memory view (homescoop#1287)

Upstream: `dlmalloc/src/dlmalloc.c`, the wrapper around dlmalloc's `malloc.c`. It's the same file in wasix-libc v2026-07-03.1 and wasi-libc 2e6fb9d8 (wasi-sdk 34), so this one patch serves both: `build-source.sh` applies it to every variant's source, and the wasi-sdk sysroot for wasm32-wasip1-threads takes the same file (t4h9).

With a shared memory, V8 refreshes another thread's cached memory length lazily, at its next interrupt or stack check (slicc-kernel#1172). malloc on thread A grows the memory (`sbrk` → `memory.grow`); malloc on thread B then hands out a block from the new pages; B's inlined `memory.fill`/`memory.copy` (memset/memcpy) is checked against the stale length and traps "memory access out of bounds". Plain stores aren't affected.

The public wrappers call `memory.grow(0)`, which refreshes this thread's view, when the block they return ends above `memory.size`:
- `malloc`, `posix_memalign` and `aligned_alloc` check the block they return;
- `calloc` is `dlmalloc` + the check + `memset` (dlcalloc's own memset would come before any check);
- `realloc` is `dlrealloc_in_place`, else `malloc` (checked) + `memcpy` + `free` (dlrealloc's own move would copy before any check).

`sbrk` is unchanged: the thread that grows sees its own grow. No upstream report (project rule).

## `dlmalloc-init-heap.patch`: the initial heap (homescoop#1287)

Upstream: `dlmalloc/src/malloc.c`. wasix-libc commented `try_init_allocator` out in bbb578df62 ("WIP: add DL"), together with its dynamic-linking work, and moved its call outside the malloc lock. This puts it back where upstream wasi-libc has it (under `PREACTION`), with the heap end per kind of main:
- static (non-PIC) programs: wasm-ld's `__heap_end`, as upstream;
- PIE dynamic mains (the PIC trees): `__heap_base` and `__heap_end` are weak, so they become GOT.mem imports. slicc-kernel's loader gives `__heap_base` (the top of the stack it places after the main's data) and resolves the unknown `__heap_end` to 0, so the end is the memory size at the first malloc. The loader grows the memory only for later dlopens, at its end, and the first malloc runs on the main thread before any other thread exists.

Both are capped at the current memory size. `test/r40.c` links with `--initial-memory=64 MiB` and mallocs 40 MiB: no `memory.grow` on -40, 640 pages of growth on -39.

## `readdir-dtype.patch`: DT_FIFO (homescoop#1124)

Upstream: `libc-bottom-half/cloudlibc/src/libc/dirent/{readdir,scandirat}.c`. WASI has no FIFO filetype, so `fd_readdir` reports one as UNKNOWN. For an UNKNOWN entry readdir and scandirat now call `fstatat` (as they already did for a zero inode), and since -37 that answers through slicc_fs `path_mode` with Linux's type bits, so `d_type` is `DT_FIFO`.

## -41: relative paths through the cwd descriptor (`chdir.c`; homescoop#1305)

Upstream's `__wasilibc_find_relpath_alloc` (which `chdir.c` defines) made every relative path absolute with the cached `__wasilibc_cwd` string and then matched a preopen, so a relative lookup reached the host as an absolute path and the host could not tell "relative to a removed cwd" from "into its replacement" (slicc-kernel#1164).
- **Relative paths:** when fd 3 is a preopen named `.` (slicc-kernel's cwd descriptor, which `chdir`, `fchdir` and fork carry), a relative path goes to fd 3 as is, with leading `./` dropped and `.` for an empty rest. Every path call that resolves through the cwd uses this: `posix.c` (open, stat, access, mkdir, unlink, rename, link, symlink, readlink, opendir, utimes, …), `at_fdcwd.c`'s `*at(AT_FDCWD, …)`, `chown.c`, `mkfifo.c`, and musl's `realpath` through `readlink`. Without such a preopen the old string join stays.
- **`make_absolute`** returns an absolute path before it syncs the cached cwd, so absolute paths no longer call `getcwd` (an ENOENT there gave ENOMEM).
- **`chdir`:** a relative path made only of `.` components (`.`, `./`, `./.`) goes to the host's `chdir` as `.`, never through `realpath` (whose answer for it is `getcwd`'s string, which names the replacement of a removed cwd); slicc-kernel gives ENOENT there and the cwd stays. Any other path `realpath` resolves keeps the physical-cwd behaviour (-18). A relative one it can't (ENOENT, e.g. `..` or `./..` once the host's `getcwd` is ENOENT in a removed cwd) goes to the host's `chdir` import with leading `./` dropped (slicc-kernel lets only a path whose first component is `..` out of a removed cwd); slicc-kernel resolves it against fd 3 and moves fd 3. The cached string is then re-read on its next use.
- **`getcwd`** is unchanged: it asks the host every time.
- **Tests:** `test/r41.c`. Live-cwd rows (relative create, `stat`, `fstatat`/`openat(AT_FDCWD)`, `access`, `mkdir`, `chdir` into a subdirectory and back with `..` and `./sub/../..`, `getcwd` after each, `realpath`, `readdir(".")`) on any kernel; with `R41_GONE=1` (slicc-kernel ≥ 1.135.6) the removed-cwd rows: `.`, `open`, `stat`, `fstatat`, `access`, `chdir` of a name and `chdir(".")`/`chdir("./.")` ENOENT with the cwd kept, `chdir("..")` and, in a second removed cwd, `chdir("./..")` work. `R41_KERNEL=1` also requires `getcwd` ENOENT there; slicc-kernel 1.143.5 ships that (slicc-kernel#1227/#1375), and CI runs it there since -42.

## -42: `/etc/hostname` first (`uname.c`; homescoop#1462)

`uname()` fills `nodename` from, in order:
1. the first line of `/etc/hostname`: up to 256 bytes are read (`O_NONBLOCK`, so a FIFO there can't block), cut at the first newline, and trimmed of spaces, tabs, CR, VT and FF at both ends;
2. `HOSTNAME`;
3. `slicc`.

A read error other than EINTR (EAGAIN from a FIFO, EIO, EISDIR) skips the file, so a short prefix is never used; the line is taken only after a newline or a real EOF. A candidate is skipped when it's empty, 65 characters or longer (`nodename` holds 64 plus the NUL), or contains a `/`, a space, a control character or DEL. A first line with no newline in the 256 bytes counts as too long. musl's `gethostname()` copies `uname().nodename`, so both change. `errno` is saved and restored, so a missing file leaves no ENOENT behind. slicc-kernel ≥ 1.140.0 serves a synthetic `/etc/hostname` with its node name to WASIX programs, and a real file written by root wins over it (slicc-kernel#1297). Once this sysroot is the floor, slicc-kernel can drop the `HOSTNAME` injection of slicc-kernel#1296 for modules with the -42 marker.

**Tests:** `test/r42.c`, the kernel created with hostname `r42-node`. Each fallback step has a row: a file line (with and without a newline, 64 characters), then the rejected lines (empty, blank, 65 and 399 characters, `/`, an inner space) falling back to `HOSTNAME`, then no file giving `HOSTNAME`, and no file with `HOSTNAME` empty or unset giving `slicc`. A FIFO at `/etc/hostname` with no writer, and one whose writer has queued only `r42-part` (the read then gets EAGAIN), give `HOSTNAME`; the first `uname.c` of this PR gave `r42-part`. A whole line in the FIFO (`r42-pipe`) is used. The FIFO rows run only where `mkfifo` can make the file, i.e. not over the kernel's synthetic one. It also checks that `errno` is untouched and that a 4-byte buffer truncates. `R42_KERNEL=1` (slicc-kernel ≥ 1.140.0) requires the kernel's own file: with `HOSTNAME` unset that gives `r42-node`.

## -43: fd 3 checked on every use (`chdir.c`, `getcwd.c`; homescoop#1571)

-41 decided once per process that fd 3 was the `.` preopen and sent every relative path there. A program that later ran `dup2(file, 3)`, `close(3)` or a `closefrom(3)` loop got ENOTDIR or EBADF for relative paths, and slicc-kernel's `getcwd` fell back to the spawn cwd.
- **The check:** `__slicc_cwd_fd_live()` (in `getcwd.c`) calls `fd_prestat_get(3)` on every relative lookup. fd 3 is the cwd only while that reports a directory preopen whose name is one character long. The name is read with `fd_prestat_dir_name` once and must be `.`; it's read again whenever the prestat check has failed in between. slicc-kernel copies a preopen's prestat on `dup2`, so a different one-character preopen put on fd 3 would pass after a first good check; slicc has no other one (its preopens are `.`, `/bin`, `/dev`, `/etc`, `/home`, `/node_modules`, `/proc`, `/root`, `/tmp`, `/usr` and `/var`).
- **Without fd 3:** relative paths are joined to `__wasilibc_cwd`, as before -41. `chdir` now keeps that string current. The realpath branch checks that the physical path is a directory, calls the host's `chdir`, and only after that returns 0 stores the path with `chdir_legacy` (if that fails, with ENOMEM, the string is re-read from `getcwd`, and `chdir` fails if that fails too). The synced flag is upstream's `__wasilibc_cwd_is_synced`, still defined in `chdir.o`; `getcwd.o` references it weakly, so a program that never links `chdir` keeps asking the host. A host `chdir` (dot-only paths, or `..` out of a removed cwd) re-reads the string from `getcwd(NULL, 0)` while fd 3 is still there; if that read fails (ENOMEM), `chdir` returns -1 rather than leave a stale string behind. A failed `chdir` (ENOENT, ENOTDIR, or the host refusing it) leaves the string and its synced flag as they were. `chdir_legacy` keeps its upstream behaviour.
- **`getcwd.c`:** upstream's file (it also defines `__wasilibc_cwd` and its lock) plus the check. When fd 3 isn't the cwd and the string is current, `getcwd()` returns the string instead of asking the host, so `realpath` and `chdir` of relative paths resolve from the right directory. With fd 3 intact it asks the host, as in -41 (ENOENT in a removed cwd stays).
- **`getcwd` termination:** the host's `getcwd` (slicc, like wasmer) reports `strlen` and writes a NUL only when there's room. Upstream's `getcwd(NULL, 0)` allocated exactly `strlen` bytes and returned an unterminated string, and a buffer of exactly `strlen` bytes came back unterminated too. -43 terminates the result itself and returns ERANGE when the NUL doesn't fit. `getcwd(NULL, 0)` allocates the reported length plus one, retrying if the cwd grew in between; `getcwd(NULL, n)` allocates `n` bytes; a non-NULL buffer of size 0 is EINVAL. A failed retry frees its block.
- **Cost:** one `fd_prestat_get` per relative path. `run-bench.mjs --probe bench-stat` with relative paths (`.` as the root, 20 interleaved rounds against -42, cert kernel): +1.5% for the readdir+lstat walk and +6% for `stat`, within this host's noise (the same run with absolute paths varied by ±11%). Checking the name on every call as well cost about +15%.
- **Tests:** `test/r43.c`. The same rows (relative `open`, `./` open, `openat`/`fstatat(AT_FDCWD)`, `stat`, `access`, create, `realpath`, `chdir real`, `getcwd`, `chdir ..`) run with fd 3 intact, after `dup2(file, 3)`, after `close(3)`, and with a new file landing on fd 3, then in a second program started in `/tmp/r43` that replaces fd 3 before any `chdir`. Each block also runs failing `chdir`s (a missing name, a file, a missing absolute path), then `getcwd` and a relative open, which must still use `/tmp/r43`. It runs `getcwd(NULL, 0)`, `getcwd(NULL, 9)` and `getcwd(NULL, 8)`, and 9-, 8- and 0-byte buffers, for the 8-byte `/tmp/r43`. -42 gives ENOTDIR/EBADF from the second block on. With fd 3 intact, -42's `getcwd(NULL, 0)` comes back unterminated (`strlen` 9), and the 8-byte buffer gives `/tmp/r43` with no NUL. The host refusing a `chdir` that `realpath` and `fstatat` accepted (only a race can do that on slicc) has no row.

## -43: `#` comments in `/etc/hostname` (`uname.c`; homescoop#1587)

hostname(5): blank lines, and lines whose first non-blank character is `#`, are skipped; the first line that's left is the name. -42 took the first line as it was, so `#comment` became the nodename and a blank first line fell back to `HOSTNAME`. `from_file` now reads up to 1024 bytes (still `O_NONBLOCK`, any read error other than EINTR still skips the file) and stops as soon as a complete non-comment line is in the buffer. If the buffer fills first, it reads one more byte: EOF means the last line ends at byte 1024 and is used as it is; more data means the candidate runs past 1024 bytes and `HOSTNAME` is used. Comments before the name must therefore fit in the first 1024 bytes. That line is trimmed and validated as in -42; if it isn't a valid name, or there's none, `HOSTNAME` is used (the lines after it aren't tried, as systemd). A FIFO holding only a comment and then EAGAIN gives `HOSTNAME`. **Tests:** new `test/r42.c` rows: `#c\nr42-after\n`, `#only\n` and `#only` with no newline, indented comments and blank lines before `r42-third`, a comment then `r42 x` (HOSTNAME), a 690-byte comment before `r42-long`, a 1024-byte file whose last line `r42-full` has no newline, a 1090-byte comment before `r42-over` (HOSTNAME), and a FIFO with `#c\n` (HOSTNAME) and then `#c\n\nr42-pipe2\n`. The `blank line` row now gives `r42-second`.

## -44: `ioctl.c`, `tcdrain.c`, `tcflush.c`, `tcsendbreak.c` — serial ports through `slicc_tty.ioctl` (`slicc_tty.h`; device access step 3e)

slicc-kernel 1.183.0 and later give a granted serial port a device file (`/dev/ttyUSB0`, `/dev/ttyACM0`) and add `slicc_tty.ioctl(fd, request, arg)`, which takes a Linux tty request with `arg` the value or the address Linux takes, and returns a WASI errno. -43 sent only `TCGETS`/`TCSETS*` and `TIOCGWINSZ` to the kernel, so a WASIX program couldn't reach the modem lines, break, the queues or a custom speed.
- **`ioctl`:** the switch is on `(unsigned)request`, so `TCGETS2` (0x802C542A) matches. These go to `slicc_tty.ioctl` as they are:
  - no argument: `TIOCEXCL`, `TIOCNXCL`, `TIOCSBRK`, `TIOCCBRK`;
  - an `int` value: `TCSBRK`, `TCSBRKP`, `TCFLSH`;
  - an address: `TIOCMGET`, `TIOCMSET`, `TIOCMBIS`, `TIOCMBIC`, `TIOCOUTQ`, and `TCGETS2`/`TCSETS2`/`TCSETSW2`/`TCSETSF2` (Linux's 44-byte `struct termios2`, which the kernel reads and writes).
  - ENOSYS (a kernel without the import) becomes EINVAL, -43's answer. Any other errno is returned, so a pipe or a file is ENOTTY and a closed fd EBADF.
- **`FIONREAD`:** Linux's 0x541B (pyserial's `TIOCINQ`) and WASIX's 1 both ask the kernel first, which answers the buffered bytes on any kernel descriptor. ENOSYS, or ENOTTY (a preopened file, which isn't a kernel descriptor), falls back to -43's `poll_oneoff`.
- **`tcdrain`:** `TCSBRK` with 1, which waits until the port has taken everything written. **`tcsendbreak`** (new member; upstream's returned 0): `TCSBRK` with 0, a 250 ms break; the duration is ignored, as musl does. **`tcflush`:** checks the queue (EINVAL), then `TCFLSH`. For all three, ENOSYS or ENOTTY (a pty: the kernel answers these only on serial nodes) falls back to the -21 code, so a pty keeps working.
- **Not changed:** `TCGETS`/`TCSETS*` still go through `tcgetattr`/`tcsetattr` (the kernel's `TCSADRAIN`/`TCSAFLUSH` drain a serial node first), `TIOCGWINSZ`/`TIOCSWINSZ` through `slicc_tty.winsize`. Requests not listed are EINVAL, as before, and never reach the kernel. The public `<sys/ioctl.h>` keeps WASIX's numbers; the Linux ones are `SLICC_LINUX_*` in `slicc_tty.h`.
- **Build:** `tcsendbreak` joins the -21 members in `build-incremental.sh`, and every `libc.a` must import `__slicc_tty_ioctl`.
- **Tests:** `test/r44.c`, on slicc-kernel 1.186.0 (`R44_KERNEL=1`) with `/dev/ttyUSB0` added by `kernel.devices.add` and a loopback hook in `test/r44.mjs` (writes come back as reads; `control('signals')` reports CTS and CD), opened through its `/dev/serial/by-id` link. Each request's answer is a row, and the hook's `control` calls (`signals`, `setSignals` for DTR/RTS and break, `flush`, `configure` with 250000, 460800, 921600 and 115200) are checked in order. The hook holds each write for 400 ms, so `TIOCOUTQ` reads 5 and `tcdrain` must wait for it, and after the hook removes the node both `FIONREAD` numbers must be EIO (the `poll_oneoff` fallback gives 0): those rows fail if either call skips the import. Pipes, a closed fd and a pty have rows too. On the cert kernel 1.132.1 the same program gives -43's answers.

## -45: `posix-spawn-attributes.patch` — pass spawn attributes to the kernel

`build-source.sh` patches wasix-libc v2026-07-03.1 before compiling each variant. The incremental overlays keep that `posix_spawn.o` and reject a source base without the import.

The first 13 arguments of `slicc.posix_spawn1` use the `proc_spawn3` layout, including the ordered dispositions used by `SETSIGDEF`. After them come the musl flags (excluding the `USEVFORK` hint), the requested process group or zero, the low and high words of the requested signal mask or zeros (signal N is bit N−1), and the PID output address. On success libc stores the PID if the caller requested it; on error it returns the kernel errno without a second spawn.

`SETSIGDEF` alone (also with `USEVFORK`) uses the new import: although 1.195.29 processes the disposition vector on both imports, 1.195.23’s `proc_spawn3` skips it. A kernel without `slicc.posix_spawn1` must return `ENOSYS` rather than report that the requested defaults were applied.

**Tests:** `cert/r45.c` reads the child’s session and process group from `/proc/self/stat` and its signal mask from `sigprocmask`. The controls compare inherited and requested dispositions, an inherited mask and its replacement, and child IDs with and without `RESETIDS`. `SIGKILL` cannot be blocked. The error rows (including a nonexistent process group) check both the errno and the absence of a child. No upstream report (project rule).

## -46: `system-environ.patch` — system() passes the caller's environment

wasix-libc v2026-07-03.1's `libc-top-half/musl/src/process/system.c` started `/bin/sh -c cmd` with a vector holding only the terminating null pointer (`char *envp = NULL; ... &envp`). Upstream musl passes `__environ`. So every command run through `system()` saw an empty environment: no `PATH`, `HOME` or `LANG`, and none of the caller's variables. `popen` already passed the environment.

The patch does what `popen.c` does: `__environ` stands for wasi-libc's lazily initialised `__wasilibc_environ`, and `system()` calls `__wasilibc_ensure_environ()` first, so a program that has not touched its environment yet passes the one it started with. `environ` is an alias of `__wasilibc_environ`, so changes through `setenv`, `unsetenv`, `putenv` or `environ` itself reach the shell. After `clearenv()` that pointer is null; a null vector would make the kernel give the child the environment the process started with, so `system()` then passes the empty vector, as Linux treats a null `envp`. The rest of the WASIX branch is unchanged: the `SETSIGDEF | SETSIGMASK` attributes from upstream, which -45 sends through `slicc.posix_spawn1`, and the return status.

- **Build:** `build-source.sh` applies the patch after `posix-spawn-attributes.patch`, before compiling each variant, so all five `libc.a` get the new `system.o`. `build-incremental.sh` keeps that member and rejects a source base whose `system.o` does not call `__wasilibc_ensure_environ`.
- **Tests:** `cert/r46.c` on slicc-kernel 1.195.29 in all five variants. The program prints a variable given by the kernel's run through `system()` before any other environment call, then sets a variable and `PATH`, unsets a variable from the run, and prints them through the shell and through a `/bin/sh` grandchild that the outer shell waits for (`; exit $?`, so the outer shell cannot exec into it). A bare command name found only in a directory on the caller's `PATH` runs a script there. `exit 7` gives `7<<8` and `system(NULL)` gives 1. After `clearenv()` the run's variable is unset. The candidate's `slicc.libc` section must name revision 46 or later. The published -45 (`slicc.libc` exactly `wasix-sysroot 2025.9.30-45`) prints the variables empty, in the grandchild too (`child: [] exit 0`), prints a different `PATH` and does not find the bare command (exit 127). No upstream report (project rule).

## -47: `lookup-name-eai-again.patch` — a resolver failure is EAI_AGAIN (homescoop#2606)

wasix-libc v2026-07-03.1 replaces musl's DNS client in `libc-top-half/musl/src/network/lookup_name.c` with one `__wasi_resolve` call. When that call failed, `name_from_dns_search` set `errno` and returned `EAI_NONAME` whatever the error, so `getaddrinfo` said "Name does not resolve" and `gethostbyname` `HOST_NOT_FOUND` for a SERVFAIL or a resolver timeout. Upstream musl returns `EAI_AGAIN` for SERVFAIL and for a nameserver that doesn't answer, and `gethostbyname2_r` turns that into `TRY_AGAIN`. Callers that retry on `EAI_AGAIN` (pip, curl, git, package managers) treated a transient failure as a permanent one.

slicc-kernel's resolver answers `ETIMEDOUT` when its uplink or the uplink's nameserver gives no usable answer within 10 s, which covers SERVFAIL, a dropped connection and a timeout, and resolves NXDOMAIN to an empty address list. The patch maps `ETIMEDOUT` and `EAGAIN` to `EAI_AGAIN`; every other error stays `EAI_NONAME`, and an empty list is still `EAI_NONAME`. `errno` is set as before.

- **Build:** `build-source.sh` applies the patch after `system-environ.patch`, before compiling each variant, and checks the new branch is in the source, so all five `libc.a` get the new `lookup_name.o`.
- **Tests:** `cert/r47.c` on slicc-kernel 1.195.29 in all five variants and on 1.205.3 in default and ehpic. `cert/r47.mjs` boots the kernel with an uplink whose nameserver, 100.100.100.100, is a DNS-over-TCP peer in the spec: it answers SERVFAIL, NXDOMAIN or an address by name, and never answers `silent.cert.test`. `getaddrinfo` (AF_INET and AF_UNSPEC) and `gethostbyname` of the SERVFAIL name give `EAI_AGAIN` and `TRY_AGAIN`, the silent name `EAI_AGAIN` after the kernel's timeout, NXDOMAIN `EAI_NONAME` and `HOST_NOT_FOUND`; once the peer answers, both names resolve. The published -46 gives `EAI_NONAME` and `HOST_NOT_FOUND` for both. No upstream report (project rule).

## -57: `ttyname.patch` — the terminal's real name

wasix-libc's `ttyname_r` answered `/dev/stdin`, `/dev/stdout` or `/dev/stderr` for descriptors 0, 1 and 2 and `ENOTTY` for every other one. In a program without a terminal it returned success and wrote no name, and it never said that a buffer is too small. The patch switches musl's own code in the same file on: it reads `/proc/self/fd/N` and checks that the name and the descriptor are the same file. `__procfdname`, which it calls, was left out of the WASI build and is now in `libc.a`, as a hidden symbol.

- **slicc-kernel:** 1.229.5 and later give the name and the matching file number (slicc-kernel#3154). On an older one the two don't match, and the answer is `ENODEV`.
- **No fallback to `/dev/tty`:** that name always means the program's controlling terminal, which may be another one than the descriptor's.
- **An opened `/dev/tty`** has the name of the real terminal. On Linux it is `/dev/tty`.

**Tests:** `cert/r57.c` and `cert/r57.mjs`, with the published -56 as the negative control. In CI the program also runs on a terminal of Linux.

## -56: `shutdown-numbers.patch` — `shutdown` counts from 0

wasix-libc gave `SHUT_RD`, `SHUT_WR` and `SHUT_RDWR` WASI's values 1, 2 and 3. Programs that write the number, and languages whose documentation does, closed the wrong side.

- **In the header:** the names are 0, 1 and 2, and `shutdown` is a small `static` function that translates and calls the symbol `shutdown`, which still takes 1, 2 and 3.
- **Why not in the libc:** objects compiled with an older header, Rust's `libc` crate and `configure` use the symbol. A new symbol would also be missing in main programs published before, and side modules built on this sysroot couldn't load in them.
- **The assembler name** `__wasilibc_shutdown_linux` is needed: without it, clang takes the static function and the symbol for the same one, and `shutdown` calls itself for ever.
- **Limits:** a program that declares `shutdown` itself, without the header, gets the old numbers. One that declares it before it includes the header doesn't compile ("static declaration follows non-static"); after the header is fine. Ruby's `include/ruby/missing.h` does so when `configure` says that `shutdown` is missing, which Ruby's `configure` sets for every WASI target. The way out is to tell it that `shutdown` exists, with `ac_cv_func_shutdown=yes` (wasix-ruby's `configure-shutdown-wasi.patch`). An attribute added in a later declaration, as gnulib's `_GL_WARN_ON_USE` does, is ignored with a warning.
- **Our static libraries:** of the six library packages searched, only libcrypto and libpython call `shutdown`. libcrypto writes 2 and closes the socket right after; compiled before, that closes only writing first, which makes no difference unless another process holds the socket too. libpython gets the number from the Python program, whose constants come from the same build. `openssl s_server` writes 1, so it needs a build on this sysroot to say goodbye properly.

**Tests:** `cert/r56.c`, `r56.cpp`, `r56old.c`, `r56quiet.c` and `r56decl.c`, with -55 as the negative control. In CI the first two also run on Linux. OpenSSH 10.7 builds unchanged on it and passes its everyday and crypto certs.

## -55: `sigaction.c`, `posix-semaphores.patch`

- **`SIGKILL` and `SIGSTOP`:** `sigaction` with a new action is `EINVAL`, as on Linux. Asking for the present one works. The kernel may name both signals in its list at startup (`__wasm_sigaction`); they are skipped there, because an error would end the program.
- **`_POSIX_SEMAPHORES`:** wasix-libc hid it with the comment that WASI has no semaphores, but it has them. Of the sources we build on this sysroot, only CPython asks for it, and wasix-python has a patch with the same effect since 3.15.3-12. That patch can go at its next relink.
- **A rule for programs:** in asyncify builds a signal handler can't call `setjmp`. It unwinds the wasm stack, and the kernel's call that delivers the signal is on it, so the program ends with `wasm trap: unreachable`. wasix-perl runs its handlers later for this reason (patch 0013).

**Tests:** `cert/r55.c`, with -54 as the negative control. In CI the same program also runs on Linux.

## -54: `poll.c`, `sigmask.c` — poll asks the kernel less

`poll_core` asked `fd_fdstat_get` about every entry with `POLLIN` or without events, before each wait. In an `ssh` transfer that was almost half of all kernel calls. The answer matters only for a descriptor that is open for writing alone (-31, -36, -40).

- **Once per call:** `ask` keeps the answer for the whole `poll`, also for a descriptor that is listed twice and for the 50 ms rounds of -31.
- **Look first:** `__slicc_poll_look` polls all entries without waiting, each `POLLIN` or empty entry as a read. If something is ready, that is the result, and nothing is asked. A pipe's write end is never readable; when its readers are gone, the read reports a hangup, and then `poll` asks and says `POLLERR`.
- **Before it waits,** `poll` asks, and then does what -40 did. With a timeout of 0 and no mask it ends there.
- **No second look with a mask:** `__slicc_poll_masked` is now the look and `__slicc_poll_wait`. The first wait after a look goes straight to `__slicc_poll_wait`.
- **Signals:** if a handler has run since `poll` began, it returns `EINTR` instead of waiting. Up to -53 a handler that ran during a question was missed.
- **Known:** a write-only regular file that the program inherited is readable on Linux, but slicc-kernel doesn't say so. When another entry is ready, `poll` misses it in that call. For one entry with `POLLIN|POLLOUT` it asks.

**Tests:** `cert/r54.c`, with -53 as the negative control. In CI the same program also runs on Linux.

## -53: `futex-eintr.patch`, `sigaction.c` — a signal ends a wait for a semaphore

slicc-kernel ends `futex_wait` when a signal arrives, and reports it as an ordinary wake-up. wasix-libc's futex function passed that on, so `sem_wait` waited again and never returned `EINTR`.

- **`__slicc_signals_interrupting`** counts, per thread, the handlers that ran without `SA_RESTART`. `__wasm_signal` raises it. When the count has changed during a wait and the value hasn't, the futex function returns `-EINTR`. musl's `__eintr_valid_flag` is for the whole program, so it can't tell which handler ran.
- **Where it is defined:** in the futex file, which every program with locks links anyway. So a program without signal handling doesn't get `sigaction.o` through it.
- **`sched_yield`:** on the async host the handler runs only at the next call into the kernel. This call is made only after a wake-up with an unchanged value.
- **Other callers:** `pthread_join`, condition variables, mutexes and read-write locks wait again after `EINTR`, and `__wait` ignores the result.
- **One difference from Linux:** there, `sem_timedwait` returns `EINTR` after an `SA_RESTART` handler too, because the kernel doesn't restart a futex wait with a timeout. Ours waits on.

## -53: `futex-zero-timeout.patch` — a wait of 0 ns ends

The futex function took a timeout of 0 for "no timeout". `sem_timedwait` and `pthread_cond_timedwait` pass 0 when the deadline is exactly the clock's present value, so they could wait forever. Now 0 is a timeout that is over; only a negative number means none.

**Tests for both:** `cert/r53.c`, on the sync and the async host, with -52 as the negative control. Apart from the difference above, its output is the same as on Linux with musl.

## -52: `pthread_kill.c`, `raise.c` — a signal for one thread (slicc-kernel#3016)

wasix-libc gives the first thread the placeholder tid `0x3fffffff`. slicc-kernel calls it thread 1. Since -19 both functions signalled the process instead, because the kernel didn't deliver to a single thread then. So when the first thread blocked a signal that was meant for it, another thread handled it.

- **`pthread_kill`** to the first thread calls `thread_signal(1, sig)`. Signal 0 still asks for the process: before slicc-kernel 1.224.1, `thread_signal` answers `EINVAL` to it.
- **`raise`** calls `thread_signal` with the calling thread's own tid. In a second thread the handler now runs in that thread, before `raise` returns. With -51 it ran in the first thread, or after `raise` had returned. Signal 0 goes the old way here too.
- **`si_code`** is `SI_TKILL` for both.
- **Kernels before 1.227.9** treat a signal for the first thread as one for the process: another thread may still take it when the first one blocks it. Everything else is the same there, down to 1.132.1.
- **Tests:** `cert/r52.c`. Its output is the same as on Linux with musl, which has no `arc4random_buf` for the two rows below. `cert/r52.mjs` also checks how a program ends or stops with bash as its parent, for `abort`, `raise` and `pthread_kill` in the first and in a second thread. -51 is the negative control.

## -52: `fork-random.patch`

A forked child draws its own random numbers. `cert/r52.c` has two rows for it.

## -51: wasix-libc v2026-10-02.1

Upstream has four commits after v2026-07-03.1: `socketpair` and `F_SETFD` honour CLOEXEC, `inet_addr` is back, scripts start with `env bash`, and signals (67b2ecc).

- **`socketpair.c` is gone.** It was the backport of the first one. `fcntl.c` stays, for the record locks; its `F_SETFD` is upstream's now.
- **Signals, upstream:** `struct pthread` has a signal mask and a pending set. `block.c` uses them for libc's own critical sections, instead of a second callback for the whole process. `pthread_sigmask`, `sigpending` and the handler use them too, because plain WASIX has no mask in the host.
- **Signals, ours:** the mask of a program stays in slicc-kernel (`sigmask.c`), where it also covers `ppoll`, `sigwait` and a new program after `exec`. So the mask in `struct pthread` has only the signals that libc blocks for itself. `sigaction.c` holds a signal back while libc blocks it (`__sig_deliver_pending` runs it afterwards) and has `__sig_register_callback`, which `_Fork` calls in the child.
- **SA_SIGINFO and SA_RESETHAND** are upstream's now as well. Ours stay: they have the sender from the kernel, and tell the kernel about the reset.

## -51: `common/net.h`, `socket-address.patch` — abstract Unix sockets

An AF_UNIX name that starts with NUL is abstract: its length is `addrlen` without the family, and every byte counts. The WASIX address has room for it: byte 1, which was padding, is the length (1 to 108), and the name follows from byte 2, with its NUL. slicc-kernel reads and writes that since 1.227.0.

- **To the kernel:** all bytes are copied and byte 1 is set. `sizeof(struct sockaddr_un)` is 112 here because of its alignment, so that length counts as 108; a longer one is `EINVAL`, as on Linux.
- **From the kernel:** a first byte of 0 with byte 1 between 1 and 108 is an abstract name, and `*addrlen` says how long. The callers start with a zeroed address (`socket-address.patch`), because an older kernel leaves byte 1 as it is.
- **Older kernels** see an empty path, as before: `EINVAL` from `bind`, `ECONNREFUSED` from `connect`, and no file.

## -51: `getpgid.c` — process groups

slicc-kernel has no WASIX call for process groups, but `/proc/<pid>/stat` has them. `getpgid` reads the group there and fails with `ESRCH` when there is no such process. Before, it was `EINVAL` for every pid but 0.

- **`getpgrp()` and `getpgid(0)`** give the same number, no longer 0. After `setpgid(0, n)`, which only stores a number in the program, both give that number, as before.
- **`tcgetpgrp`** has to agree with `getpgrp`, because programs compare the two to see whether they are in the foreground. It gives the terminal's group from the same file, or ours when the kernel names none or our own group there. So a program that called `setpgid(0, n)`, which the kernel doesn't hear of, still finds itself in the foreground. A descriptor that isn't a terminal is `ENOTTY`; before, it was 0.
- **`tcsetpgrp`** still only stores a number in the program, but in a variable of its own that `tcgetpgrp` reads. Upstream writes it over our own group, so after `tcsetpgrp(tty, child)` a program looked as if it were in the foreground. A descriptor that isn't a terminal is `ENOTTY`.
- **Background jobs** are recognised on slicc-kernel 1.227.3 and later. Older kernels write the process's own group in the field for the terminal's group, so there a background job still looks like a foreground one.
- **Unchanged:** `getsid`, `setsid` and `setpgid` for another process fail with `EINVAL`.

## -50: `signal-wait-errors.patch`, `raise.c` — kill and waitpid report errors (homescoop#3255)

wasix-libc v2026-07-03.1 returned the WASI error number from `kill`, so `kill(pid, 0)` for a process that doesn't exist was 71 instead of -1 with `ESRCH`. Programs compare with -1 or with less than 0, and took it for success. `killpg` calls `kill`.

- **Signal numbers:** `proc_signal` takes 8 bits, so 256 counted as 0 and 266 as SIGUSR1. `kill` and `raise` refuse everything outside 0 to 64 with `EINVAL`.
- **`waitpid`:** with `WNOHANG` and no finished child, `proc_join` succeeds with the status NOTHING and leaves the pid empty. `waitpid(-1, ...)` looked at the pid first and made `ECHILD` of it. A NULL status is allowed, but was written to, at address 0.
- **`wait4`, `wait3`:** `waitpid` has already set `errno`; `__syscall_ret` then took its -1 for error 1, `E2BIG`. `struct rusage` was never filled in. It is now zero for a child that was waited for, since slicc-kernel doesn't report its usage.
- **`sigqueue`, `sigaltstack`:** WASIX has neither. They returned `EINVAL` as a value; now they fail with `ENOSYS`.

Two answers come from slicc-kernel and aren't in the test: `kill` of a child that has ended but hasn't been waited for (`ESRCH`, on Linux 0), and `pthread_kill` with signal 0 to a second thread (`EINVAL`, on Linux 0). slicc-kernel#2942 changes both.

- **Build:** `build-source.sh` applies the patch after `exec-environ.patch`. `build-incremental.sh` rejects a source base whose `kill.o` does not set `errno`.
- **Tests:** `cert/r50.c` and `cert/r50.mjs`, with the published -49 as the negative control.

## -49: `exec-environ.patch` — exec passes the current environment (homescoop#2991)

wasix-libc v2026-07-03.1's `execv` called `proc_exec4` with a null environment, and `execl` calls `execv`. A null pointer tells slicc-kernel to use the environment the process started with. So every change through `setenv`, `unsetenv`, `putenv` or `environ` was lost, and a variable the program had removed came back in the new program. musl's `execv` is `execve(path, argv, __environ)`, and now ours is too.

The other functions passed the right vector, but handed a null one on. `environ` is null after `clearenv()`, so `execvp`, `execlp` and `popen` then brought the whole starting environment back, and so did `execve`, `execle`, `posix_spawn` and `posix_spawnp` called with a null environment. musl passes null to Linux, which treats it as an empty vector, so `__execvpe` and `__posix_spawn` now pass an empty one.

`execvpe` was an alias of `__execvp`, which has no environment argument. wasm-ld replaces a call with the wrong signature by a trap, so calling it ended the program. It is now a function of its own that passes its third argument on. `unistd.h` still hides it, so a program has to declare it itself.

`fexecve` still fails with `EINVAL`. musl runs `/proc/self/fd/N`, and slicc-kernel (tried up to 1.217.1) gives ENOENT for that path.

- **Build:** `build-source.sh` applies the patch after `system-environ.patch`, before compiling each variant. `build-incremental.sh` rejects a source base whose `execv.o` does not call `__wasilibc_ensure_environ`.
- **Tests:** `cert/r49.c` and `cert/r49.mjs`, with the published -48 as the negative control.

## -48: `sigmask.c` — pselect and ppoll without a timeout (homescoop#2866)

`__slicc_poll_masked` looks at the descriptors under the current mask before it swaps the call's mask in, so that a ready descriptor wins over a pending signal (-36). That look returned at once only when the caller had passed a clock subscription. With descriptors alone it was `poll_oneoff` without a timeout: it waited under the old mask, and a signal the call's mask unblocks stayed pending. The look now always has a zero clock, in a buffer with room for one more event than the caller's.

## -48: `iconv.patch`, `qsort.patch`, `regcomp.patch` — musl's current code

wasix-libc has musl 1.2.2's copies of these files. The patches bring them to musl's git master, commit `7813e9119eb5fe681b6750b8a033a0490bca0941`. To check an update, compare with that commit.

- `iconv.patch`: `src/locale/iconv.c`, `codepages.h` and the new `gb18030utf.h` are byte for byte musl's.
- `regcomp.patch`: `src/regex/regcomp.c` is byte for byte musl's.
- `qsort.patch`: the algorithm in `src/stdlib/qsort.c` is musl's. Only the context lines are adapted: wasix-libc's file predates musl's `qsort_r`, so its functions have no `arg` parameter, and `qsort_r` isn't added.

## -48: `iconv-utf8.patch` — iconv in the C locale

musl's `iconv` switches the thread to its UTF-8 locale and then calls `mbrtowc` and `wctomb`. In wasix-libc those two look only at what `setlocale` set for the process, so in a program that never calls it, iconv could not convert to or from UTF-8 beyond ASCII. musl names the two functions through macros marked "Adapt as needed"; the patch, applied after `iconv.patch`, puts an encoder and a decoder that don't depend on the locale there.
