# Negative proof (wasix-sysroot)

## 2025.9.30-56: ttyname calls the terminal /dev/stdin, and knows only descriptors 0, 1 and 2 (-57)

CI builds `cert/r57.c` against the published `@ai-ecoverse/wasix-sysroot@2025.9.30-56` and runs it on slicc-kernel 1.230.2. On a terminal and in `screen`, descriptors 0, 1 and 2 must be `/dev/stdin`, `/dev/stdout` and `/dev/stderr`, and `dup(0)`, 0 as descriptor 123, an opened `/dev/tty` and the opened `/dev/stdin` must fail with `ENOTTY`. A closed descriptor and -1 must give `ENOTTY` instead of `EBADF`. A buffer that is too small must return 0 and hold a name without an end. Without a terminal, every call must return 0 and write no name. The other rows must match the candidate's, so a program that doesn't build or start fails the control.

## 2025.9.30-55: shutdown counts from 1 (-56)

CI builds `cert/r56.c` against the published `@ai-ecoverse/wasix-sysroot@2025.9.30-55` and runs it on slicc-kernel 1.195.29 and 1.230.2. `SHUT_RD`, `SHUT_WR` and `SHUT_RDWR` must be 1, 2 and 3. `shutdown(fd, 0)` must be `EINVAL`, 1 must close reading, 2 writing and 3 both. The rows with the names must match the candidate's, so a program that doesn't build or start fails the control.

## 2025.9.30-54: sigaction accepts SIGKILL and SIGSTOP, and unistd.h has no _POSIX_SEMAPHORES (-55)

CI builds `cert/r55.c` against the published `@ai-ecoverse/wasix-sysroot@2025.9.30-54` and runs it on slicc-kernel 1.195.29 and 1.230.2. The six calls of `sigaction` that set an action for `SIGKILL` or `SIGSTOP` must return 0, `signal` must return the action before, and `_POSIX_SEMAPHORES` must be missing. The other rows must match the candidate's, so a program that doesn't build or start fails the control.

## 2025.9.30-53: poll asks about every entry each time, and misses a signal while it asks (-54)

CI builds `cert/r54.c` against the published `@ai-ecoverse/wasix-sysroot@2025.9.30-53` and runs it on slicc-kernel 1.195.29 and 1.230.2, on the sync and the async host. The counts must be -53's: two questions for a socket that is listed twice, also when it is readable, four when its peer is gone, and one per 50 ms round for a readable descriptor without events. A signal whose handler runs during such a question must leave `poll` waiting until its timeout (`0, handler 1`). `ppoll` on a write-only file and an idle pipe, with a pending signal that the mask unblocks, must fail with `EINTR` although the file is ready. On newer kernels a write-only `/dev/null` isn't readable. Every other row must match the candidate's, so a program that doesn't build or start fails the control.

## 2025.9.30-52: a signal doesn't end a wait for a semaphore, and a wait of 0 ns never ends (-53)

CI builds `cert/r53.c` against the published `@ai-ecoverse/wasix-sysroot@2025.9.30-52` and runs it on slicc-kernel 1.195.29 and 1.230.2, on the sync and the async host. The four calls of `sem_wait` and `sem_timedwait` with a handler without `SA_RESTART` must run the handler and return 0 only after the other thread's `sem_post`. The futex wait of 0 ns must hang until `SIGALRM` ends the program (status 142). Every other row up to there must match the candidate's, so a program that doesn't build or start fails the control.

## 2025.9.30-51: raise and pthread_kill to the first thread signal the process (-52, slicc-kernel#3016)

CI builds `cert/r52.c` against the published `@ai-ecoverse/wasix-sysroot@2025.9.30-51` and runs it on slicc-kernel 1.195.29 and 1.230.2. The four rows that handle a signal from `pthread_kill` to the first thread or from `raise` there must say `SI_USER` instead of `SI_TKILL`. In a second thread, fewer than 200 of 200 calls of `raise` may run the handler before they return. The other rows of `r52 basic` must match the candidate's, so a program that doesn't build or start fails the control.

## 2025.9.30-50: getpgid knows no process, and abstract socket names are refused (-51)

CI builds `cert/r51.c` against the published `@ai-ecoverse/wasix-sysroot@2025.9.30-50` (`slicc.libc` exactly `wasix-sysroot 2025.9.30-50`) and runs it on slicc-kernel 1.195.29 and 1.230.2. On 1.230.2, 26 of the 42 rows must differ from Linux, each with the value listed in `cert/r51.mjs`: `getpgrp()` is 0 and `getpgid` fails with `EINVAL` for every process but 0; `tcgetpgrp` returns 0 for a pipe and for a closed descriptor, and `tcsetpgrp` returns 0 for a pipe; `bind` to a name that starts with NUL is `EINVAL` and `connect` `ECONNREFUSED`.

## 2025.9.30-49: kill reports success, and waiting for any child fails while one runs (-50, #3255)

CI builds `cert/r50.c` against the published `@ai-ecoverse/wasix-sysroot@2025.9.30-49` (`slicc.libc` exactly `wasix-sysroot 2025.9.30-49`) and runs it on slicc-kernel 1.195.29 and 1.223.0. 34 of the 61 rows must differ from Linux, each with the value listed in `cert/r50.mjs`: `kill` and `killpg` return 71 for a missing process, 63 for another user's and 28 for a signal that doesn't exist, all without `errno`; signal 256 counts as 0 and `SIGUSR1 + 256` as SIGUSR1, in `raise` too; `waitpid(-1, WNOHANG)` gives ECHILD while a child runs, so a loop that collects finished children stops early; `wait3` and `wait4` give E2BIG for every error and leave `struct rusage` as it was; `waitpid` with a NULL status writes to address 0; `sigqueue` and `sigaltstack` return 28. The other 27 rows must match the candidate's, so a program that doesn't build or start fails the control.

## 2025.9.30-48: execv and execl start the new program with the old environment (-49, #2991)

CI builds `cert/r49.c` against the published `@ai-ecoverse/wasix-sysroot@2025.9.30-48` (`slicc.libc` exactly `wasix-sysroot 2025.9.30-48`) and runs it on slicc-kernel 1.195.29 and 1.217.1. The run starts with `R49_CHANGE=old` and `R49_GONE=secret`; the program changes the first, removes the second and adds others. These rows must give the child exactly the environment the run started with, `R49_GONE=secret` included: `execv` and `execl` after any change; `execvp`, `execlp` and `popen` after `clearenv()` or `environ = NULL`; `execve`, `execle`, `posix_spawn` and `posix_spawnp` with a null environment. A forked `execl("/bin/sh", "sh", "-c", ...)`, which is what Perl's `system` does, prints `shell: [old] [kept] [secret] []`. Calls to `execvpe` must trap (exit 134). Every other row must match the candidate's, so a program that doesn't build or start fails the control.

## 2025.9.30-47: pselect and ppoll without a timeout miss the signal their mask unblocks (-48, #2866)

CI builds `cert/r48.c` against the published `@ai-ecoverse/wasix-sysroot@2025.9.30-47` (`slicc.libc` exactly `wasix-sysroot 2025.9.30-47`) and runs it on the cert kernel 1.132.1 and on 1.209.1. With a NULL timeout, an empty pipe and a mask that unblocks SIGUSR1, a signal pending at the call or sent during it doesn't end the call. A helper process writes a byte 3 s later, so that the run ends: `pselect forever during empty open: 1 handled=0 pending=1 total=1 helper=yes`, where Linux and -48 give `-1 EINTR handled=1 pending=0 total=1 helper=no`. With a NULL timeout and a mask that blocks SIGUSR1 while the process has it unblocked, -47 ends the call with EINTR (`held by the call's mask: -1 EINTR`), where Linux and -48 wait for the byte. The spec requires exactly these six rows to differ and the other 122 to match.

## 2025.9.30-47: iconv and UTF-8 in the C locale, invalid EUC-KR input (-48)

CI builds `cert/r48text.c` against the published -47 on the cert kernel and requires these rows to differ from the candidate's. In a program that never calls `setlocale`: EUC-KR and Latin-1 to UTF-8, and the UTF-8 comparison with `wcrtomb` and `mbrtowc`. In both locales: the invalid pair `c8 41`, which must give EILSEQ. In regcomp: `\(a\1\)`, which must give "Invalid back reference". With the C.UTF-8 locale set, valid EUC-KR and Latin-1 text and the comparison must match. Every qsort row passes on -47 too, so those are coverage, not a negative.

## 2025.9.30-46: a SERVFAIL or a resolver timeout is EAI_NONAME, not EAI_AGAIN (-47, #2606)

CI builds `cert/r47.c` against both the candidate and the published `@ai-ecoverse/wasix-sysroot@2025.9.30-46` and runs both on slicc-kernel 1.195.29, booted with an uplink whose nameserver the spec answers. The -46 binary's `slicc.libc` section must read exactly `wasix-sysroot 2025.9.30-46`. For the name the nameserver answers SERVFAIL, -46 gives `getaddrinfo inet servfail.cert.test: EAI_NONAME Name does not resolve`, the same for AF_UNSPEC, and `gethostbyname servfail.cert.test: HOST_NOT_FOUND`. For the name it never answers, -46 gives EAI_NONAME after the kernel's 10 s resolver timeout (10010 ms in a local run, default variant, 2026-12-19). The NXDOMAIN, NOERROR and healed rows must match the candidate's, so the run shows the lost EAI_AGAIN and not a broken harness. The candidate gives `EAI_AGAIN Try again` and `TRY_AGAIN` for those rows.

## 2025.9.30-42: relative paths after dup2 over fd 3 or close(3) (r41b, -47 coverage, #1147)

`test/r41b.c` against npm -42 on the cert kernel 1.132.1 (default variant, 2026-12-19): FAIL. With fd 3 intact every row passes. After `dup2(file, 3)` each relative row is `ENOTDIR`: `lnk/f` through the symlinked directory, `chdir lnk`, the 1206-byte `in/..` path, `rename`, `link` on the tmpfs, `symlink` and `readlink`. `getcwd` says `/tmp`, the spawn cwd. After `close(3)` the same rows are `EBADF`. -43 and later, -46 included, pass every row in all five variants.

## 2025.9.30-38: no memory.grow in the public allocators (dlmalloc-view, -47 coverage, #1147)

CI runs `test/dlmalloc-view.mjs` with the published -38 as `--against`. In each of -38's five variants, `malloc`, `calloc`, `realloc`, `posix_memalign` and `aligned_alloc` in `dlmalloc.o` have no `memory.grow` and no `memory.size`, so the check fails them; it must, or the run fails. -39 and later, -46 included, have both in all 25 (`realloc` three of each), checked in a local run on 2026-12-19.

## 2025.9.30-37: POLLIN|POLLHUP on drained pipes and FIFOs (r47poll, -47 coverage, #1147)

`cert/r47poll.c` against npm -37 on the cert kernel 1.132.1 (default variant, Node entry, 2026-12-19): FAIL. `pipe drained to EOF`, `pipe after the EOF read`, `fifo empty, writer gone` and `fifo drained to EOF` give `1 revents=POLLIN|POLLHUP`, and both 300000-byte loops end on a 0-byte read (`ended_on_hup_alone=0 eof_read=1`), with no byte lost. -38 and later give POLLHUP alone. -46 passes every row in all five variants on 1.132.1, and in the default variant on 1.205.3.

## 2025.9.30-45: system() runs its shell with an empty environment (-46)

CI builds `cert/r46.c` against both the candidate and the published `@ai-ecoverse/wasix-sysroot@2025.9.30-45` and runs both on slicc-kernel 1.195.29. The -45 binary's `slicc.libc` section must read exactly `wasix-sysroot 2025.9.30-45`. Its shell prints the variable from the kernel's run and the one set with `setenv` as empty (`start: [] exit 0`, `var: [] exit 0`). The `/bin/sh` grandchild, which the outer shell waits for (`; exit $?`), runs and prints the value empty too (`child: [] exit 0`), so the row shows the lost variable and not a shell that failed to start. Its `PATH` is not the caller's, and the bare command `r46-found` on the caller's `PATH` is not found (`bare:  exit 127`). The rows that do not depend on the environment must still match the candidate: `exit 7` gives 1792 (`7<<8`), `system(NULL)` gives 1, and a variable removed with `unsetenv` or cleared with `clearenv` is unset. The program has to exit 0 and print exactly nine rows, so a build or startup failure does not count.

## 2025.9.30-44: spawn attributes do not reach the kernel (-45)

CI builds `cert/r45.c` against both the candidate and the published `@ai-ecoverse/wasix-sysroot@2025.9.30-44` and runs both on slicc-kernel 1.195.29. The -44 binary imports `proc_spawn3`, not `slicc.posix_spawn1`. Its SETSID and SETPGROUP(0) children keep the parent’s session and process group, and the SETSIGMASK child reports an empty mask instead of signals 1, 31, 40 and 64. Both scheduling flags and an unknown bit passed through the attribute object start a child instead of returning ENOTSUP and EINVAL, respectively. The negative control checks those specific differences and requires the ordinary spawn to succeed; a build or startup failure does not count.

## 2025.9.30-43: no serial ioctls through slicc_tty (-44; device access step 3e; 2026-11-14)

`test/r44.c` with `R44_KERNEL=1` against npm -43 (default variant, slicc-kernel 1.186.0, Node entry, `/dev/ttyUSB0` from `kernel.devices.add` with a loopback hook): FAIL. On the node, -43 gives `TIOCEXCL: EINVAL`, `TIOCMGET: EINVAL`, and EINVAL for `TIOCMBIC`, `TIOCMBIS`, `TIOCMSET`, `TIOCSBRK`, `TIOCCBRK`, `TCSBRKP`, `TIOCOUTQ`, `TCFLSH`, `TCGETS2`, `TCSETS2`, `TCSETSW2`, `TCSETSF2` and `TIOCNXCL`; `ioctl(fd, 0x541B)` (Linux's `FIONREAD`, pyserial's `TIOCINQ`) is EINVAL, so `pending: -1`; `tcsendbreak` returns 0 without reaching the port, and `tcdrain` returns 0 at once while the hook still holds the write (`tcdrain: 0 waited=0`, `TIOCOUTQ` EINVAL). After `remove()` of the node, WASIX `FIONREAD` gives `0` from `poll_oneoff` instead of EIO. The same two rows also fail for a libc whose `tcdrain` and `FIONREAD` skip the import (checked with such a build: `waited=0`, `removed FIONREAD linux: 0`). The hook sees no `signals`, `setSignals` or `break` call and none of the three custom speeds, only the `tcflush` and `tcsetattr` B115200 that went through `tcsetattr`. On a pipe the same requests are EINVAL instead of ENOTTY, and on a closed fd EINVAL instead of EBADF. -44 passes every row in all five variants, and still gives -43's answers on the cert kernel 1.132.1, which has no `slicc_tty.ioctl`.

## 2025.9.30-42: relative paths after dup2 over fd 3, and `#` lines in /etc/hostname (-43; #1571, #1587; 2026-10-22)

`test/r43.c` against npm -42 (default variant, Node entry): FAIL on the cert kernel 1.132.1 and on slicc-kernel 1.144.1. With fd 3 intact every row passes. After `dup2(file, 3)`, -42 gives `dup2: open real/f: ENOTDIR`, and the same for `./real/f`, `openat`/`fstatat(AT_FDCWD)`, `stat`, `access`, `realpath` and `chdir real`; `create real/g` fails and `getcwd` says `/tmp` (the spawn cwd) instead of `/tmp/r43`. After `close(3)` the same rows are EBADF, and with a new file on fd 3 ENOTDIR again. Absolute paths work throughout. Even with fd 3 intact, -42's `getcwd(NULL, 0)` returns an unterminated string (`strlen` 9 for `/tmp/r43`), and `getcwd` into an 8-byte buffer returns `/tmp/r43` with no NUL instead of ERANGE. -43 resolves every row against `/tmp/r43`, in all five variants.

`test/r42.c` against npm -42 (default variant, cert kernel): FAIL. `#c\nr42-after\n` gives `comment line: 0 #c`, `#only\n` gives `#only`, `#c\nr42 x\n…` gives `#c`, and a blank first line before `r42-second` gives `r42-env` (HOSTNAME). -43 gives `r42-after`, `r42-env`, `r42-env` and `r42-second`, in all five variants.

## 2025.9.30-41: gethostname() ignores /etc/hostname (-42; #1462; 2026-10-21)

`test/r42.c` against npm -41 (default variant, Node entry, the kernel created with hostname `r42-node`): FAIL on the cert kernel 1.132.1 and with `R42_KERNEL=1` on slicc-kernel 1.140.0. With `/etc/hostname` holding `  r42-file \t\r\nsecond\n`, `r42-nonl` or a 64-character name, -41 gives `gethostname: 0 r42-node` (HOSTNAME) for each. On 1.140.0 it also gives `slicc` with HOSTNAME unset although the kernel serves `/etc/hostname` (`r42-node`). -42 gives `r42-file`, `r42-nonl`, the 64-character name and `r42-node`, in all five variants on both kernels.

## 2025.9.30-40: relative paths in a removed cwd reach its replacement (-41; #1305; 2026-10-21)

`test/r41.c` with `R41_GONE=1` against npm -40 (default variant, slicc-kernel 1.142.2, Node entry): FAIL. The live-cwd rows pass; after `rmdir` of the cwd and `rename n d`, -40 gives `gone: readdir .: 1 x`, `gone: open x: 0 new`, `gone: stat x: 0`, `gone: fstatat AT_FDCWD x: 0`, `gone: access x: 0`, `gone: chdir x: ENOTDIR`, and `gone: chdir .: 0` / `gone: chdir ./.: 0` followed by `gone: open x after chdir .: 0 new` (chdir(".") moved the cwd onto the replacement); in the second round `gone2: open y: 0 two`. Every relative path was joined to the cached cwd string `/tmp/r41/d` and resolved in the replacement. -41 gives ENOENT for all of them and the cwd stays put; `chdir("..")` and `chdir("./..")` land in `/tmp/r41`, in every variant, and with `R41_KERNEL=1` on a kernel whose `getcwd` is ENOENT there.

## 2025.9.30-39: the initial memory unused, sigsetjmp(bufs[i++]), poll, readdir (-40; #1287, #1120, #1119, #1124; 2026-10-20)

`test/r40.c` against npm -39 (default and ehpic, slicc-kernel 1.132.1, Node entry):
- **heap:** FAIL, `heap: initial 1025 pages, grew 640 pages`. A 64 MiB initial memory, and 40 MiB of mallocs still grew it by 40 MiB, because malloc never used the initial pages. -40: `grew 0 pages` in all five variants, PIE mains included.
- **sigsetjmp:** `sigsetjmp(bufs[i++], 1)` sets `i` to 2, and the `siglongjmp(bufs[0], 5)` traps (`wasm trap: unreachable`, rc 134; #1120).
- **poll and readdir** on -36…-39 (from #1119 and #1124): `poll(POLLIN)` on a reader-less write end times out with `0 revents=0`, and on an O_WRONLY regular file it gives `0` when stdin is a file; `readdir` gives `DT_UNKNOWN` for a FIFO.

## 2025.9.30-38: a memset into memory another thread's sbrk just grew can trap (-39, #1287)

`test/r39.c` against npm -38 (ehpic variant, slicc-kernel 1.125.0, Node entry, 2026-10-19), in batches of 20 alternating with the patched libc: **5 of 320 runs** end `rc=134 r39: wasm trap in thread N: memory access out of bounds` (1/40, 1/40 and 1/40 in three single batches, then 2/200 alternating). With `dlmalloc-memory-view.patch`, the same harness gives **0 of 300**: first -38's libc.a with only dlmalloc.o swapped (0/100 and 0/200 alternating), then -39 built from source, which gives 0/40 in each of the five variants. The race is V8's lazy update of another thread's memory length (slicc-kernel#1172); the rate depends on load, and the canary in slicc-kernel#1173 sees about 8%.

## 2025.9.30-37: POLLIN on an empty pipe read end whose writers are gone (-38, #1133)

`test/r36.c` against npm -37 on slicc-kernel 1.125.0 (2026-10-18): `poll POLLIN on an empty read end, writer gone: 1 revents=POLLIN|POLLHUP`. Linux, and -38, give `POLLHUP`.

## 2025.9.30-36: wasi-libc's S_IF* values, devices without permission bits (-37)

`test/r38.c` against npm -36 (default variant, cert kernel, 2026-10-18): FAIL at the first line, `S_IFMT=160000 S_IFSOCK=160000 … S_IFIFO=140000` (Linux: 170000, 140000, 010000; #1015). `/dev/null` and `/dev/zero` stat as `020000`, with no permission bits (#1112; coreutils: 020666).

## 2025.9.30-35: EINTR over a ready fd, gethostname wasmer.sh, POLLIN hides POLLOUT (-36)

`test/r36.c` against npm -35 on slicc-kernel 1.120.2's Node entry (2026-10-18):
- `ppoll`, `pselect` and `epoll_pwait` each give `-1 EINTR pending_after=0`: the pending SIGUSR1 ran instead of the ready fd being reported (#949).
- `gethostname: 0 wasmer.sh` (#1050).
- `poll POLLIN|POLLOUT on a write end, reader gone: 1 revents=POLLIN|POLLERR|POLLHUP`, and `POLLOUT on a socketpair end, peer closed: 1 revents=POLLHUP` (#975).
- `test/r37.c` (default variant, cert kernel): rc 70, `[object WebAssembly.Exception]` at the first plain `siglongjmp` (#1059).

## 2025.9.30-34: handlers ignore sa_mask, and a handler's own signal nests (-35, slicc-kernel#975)

`test/r35.c` against npm -34 on slicc-kernel 1.120.2's Node entry (2026-10-17): FAIL. Both cases print `usr2_inside=1 max_depth=2 order=<2<>>`. The SIGUSR2 that `sa_mask` should hold back runs inside the SIGUSR1 handler, and the handler's own SIGUSR1 nests even without `SA_NODEFER`. -35 gives `<><>2` (depth 1), and `<<>>2` with `SA_NODEFER`.

## 2025.9.30-33: no flock, SA_SIGINFO handlers never run, no sender in siginfo_t, POLLHUP on a write end (-34)

On slicc-kernel 1.117.3's Node entry (2026-10-17):
- **flock:** `test/r33.c` doesn't link against -33 (`run-modes.mjs --probe r33 --tarball <-33>`): `wasm-ld: error: … undefined symbol: flock`. `<sys/file.h>` declares it, but libc defines nothing.
- **SA_SIGINFO:** a program that installs an `SA_SIGINFO` handler for SIGHUP and calls `raise(SIGHUP)` prints `got=0` on -33 and on -32: the handler never runs. -34 runs it (r33: `signo=1 code=SI_USER pid=sender`).
- **The sender:** -33's `sigwaitinfo` reports a forked child's `kill` as `si_pid` 0 (homescoop#770). -34 gives the child's pid.
- **poll:** for a pipe write end whose reader has closed, `poll(POLLOUT)` returns `revents=POLLHUP` on -33 (#629). -34 returns `POLLOUT|POLLERR`.
- **mkfifo (#878):** -33's libc has no `mkfifo`, `mkfifoat`, `mknod` or `mknodat`, and `<sys/stat.h>` hides them (`WASI has no fifo`), so `test/r34.c` doesn't compile against -33. On 1.120.0, -34 makes the FIFO.

## 2025.9.30-32: unverifiable root, no __cxa_thread_atexit (-33, homescoop#890, #864)

**Supply chain.** -32's `recipe.yaml` `source.url` is our own npm `@ai-ecoverse/wasix-sysroot@2025.9.30-14`, a local build. Every libc, libc++, compiler-rt, crt object and header in -15…-32 comes from it, and nothing records how it was made. The cert lane marks -29…-32 FAIL ("unverifiable input"). -33's only inputs are public, sha256-pinned tarballs:
- wasix-libc v2026-07-03.1;
- llvm-project 6bb93a24;
- wasix-org's LLVM 21.1.206 release.

They are built by `build-source.sh` + `build-incremental.sh` in ladder-pr.

The comparison also corrects the record about -14: it wasn't wasix-libc v2025-09-02.1, the tag this recipe named. Its libc defines `__wasi_context_*`, `__wasi_proc_spawn3`, `proc_exec4`, `proc_fork_env` and `proc_exit2`, which first appear in v2026-06-25.1/v2026-07-03.1, and it lacks v2025-09-02.1's `__wasilibc_exec_combine_strings`.

**Behaviour.** `test/cxx-eh.mjs` (four EH trees × wasm-clang 24 and wasixcc clang 21, C++ exceptions and std::terminate) with npm's -32 as `--sysroot`, against wasm-clang 24.0.0-21 on slicc-kernel 1.100.0's Node entry (2026-10-17), fails at the link: `wasm-ld: error: … undefined symbol: __cxa_thread_atexit`, from the `thread_local std::string`. -32's libc++abi has no `__cxa_thread_atexit` (#211). -33 passes all 8 builds (`caught=117107 dtors=2 tl=tls seen=in thread`, and the terminate handler). Without `eh-compat/gxx_wasm_personality.c`, -33 fails the same spec with `undefined symbol: __gxx_wasm_personality_v0`. LLVM 24 codegen calls that personality, and LLVM 20's libunwind names it `_Unwind_CallPersonality`.

## 2025.9.30-31: no kernel sigwait, inherited ignores read as SIG_DFL (-32, homescoop#520, #740, #466)

`run-modes.mjs --tarball ai-ecoverse-wasix-sysroot-2025.9.30-31.tgz --probe r32 --kernel @ai-ecoverse/slicc-kernel@1.108.1`, default variant, 2026-10-16: FAIL. The kernel has all three imports (the probe calls them itself), but -31's libc doesn't use them. Every sigwait line is ENOSYS:

```text
sigwait: Function not implemented sig=-7 handler=0
sigwaitinfo: -1 Function not implemented signo=0 code=? handler=0
sigtimedwait 200ms: -1 Function not implemented early
sigtimedwait 0: -1 Function not implemented fast
sigtimedwait bad: -1 Function not implemented
sigtimedwait through a handled alarm: -1 Function not implemented alarm=0 early
sigwaitinfo from another thread's kill: -1 Function not implemented off handler=0
```

-32 passes r32 in all five variants on 1.108.1, and its fallback branch on 1.100.1.

`SA_NOCLDWAIT` already reaches the kernel on -31 (its `sigaction_set` passes `sa_flags` raw), so that line is the kernel's, not a -32 change. The epoll_pwait race loop (200 rounds) didn't hit the swap window on -31 either, in this run. The atomic wait is the kernel's #783 and is covered by its own integration tests. Here, `build-incremental.sh` checks that every libc.a references `slicc.sigmask_epoll_wait`, and r32 checks the result.

## 2025.9.30-30: AF_UNIX addresses, events-0 hangup (-31, homescoop#515, #464)

`run-modes.mjs --tarball ai-ecoverse-wasix-sysroot-2025.9.30-30.tgz --probe r31` on slicc-kernel 1.100.1 (2026-10-16): FAIL.
- `bind(…, sizeof(struct sockaddr_un))` gives `-1 Success`: `sockaddr_to_wasi` refused the 108-byte path area and returned -1, which became errno.
- A python program that binds with the exact length (thr_yix6z44j96's repro, wasix-python 3.14.2-21) gets `(0, b'')` from `getsockname`, from `accept`'s peer and from the client's `getpeername`, so `multiprocessing.Manager()` fails (#515).
- `poll`/`ppoll` with an events-0 entry on a pipe whose writer closed give `0 revents=0` after the full 2 s (`slow`), and the write end of a pipe whose reader is gone reports nothing.

-31 passes every r31 line in all five variants.

## 2025.9.30-29: no POSIX record locks in the headers or libc (-30, homescoop#407)

`run-modes.mjs --tarball ai-ecoverse-wasix-sysroot-2025.9.30-29.tgz --probe r30lock`, 2026-10-16: the probe doesn't build (`F_SETLK`, `F_GETLK`, `F_SETLKW`, `F_RDLCK`/`F_WRLCK`/`F_UNLCK` undeclared, `lockf` undeclared and not in libc.a). Programs carried their own numbers and no-op stubs (wasix-python's `fcntl_wasix_extra.h` uses 7/8/9 with `--wrap=fcntl`), so no lock ever reached the kernel, and python's sqlite could write through another process's lock (homescoop#407).

## 2025.9.30-29: no named semaphores between processes (-30, homescoop#486)

`run-modes.mjs --tarball ai-ecoverse-wasix-sysroot-2025.9.30-29.tgz --probe r30` with `R30_SEM=1` on slicc-kernel 1.99.0, which has `slicc.sem_*` (2026-10-16): FAIL with `R30_SEM=1 but sem_open: No such file or directory`. -29's musl `sem_open` creates `/dev/shm/sem.r30a`, which this kernel doesn't keep (slicc-kernel#716). Even with a working `/dev/shm`, the `MAP_SHARED` page it maps wouldn't be shared with a forked or spawned process. -30 passes every r30 line in all five variants.

## 2025.9.30-28: poll/ppoll refuse events 0, epoll_ctl misnumbers its ops (-29, homescoop#394, #443)

`run-modes.mjs --tarball ai-ecoverse-wasix-sysroot-2025.9.30-28.tgz --probe r29 --kernel-dir <slicc-kernel 1.97.0>`, default variant, 2026-10-16: FAIL. Every poll/ppoll case is ENOSYS; `epoll_create1` drops `EPOLL_CLOEXEC`; a second ADD "succeeds" (it arrives as WASIX op 1, which the kernel takes as add-or-modify); errors come back as positive values (44 ENOENT, 28 EINVAL) instead of -1; `data.u64` 0x100000000 comes back as the fd (14) with garbage above; `epoll_wait` stops at 64; `epoll_pwait` ignores its mask and sleeps its 3 s:

```text
poll mixed: -1 Function not implemented revents=0,0,0,0
poll none: -1 Function not implemented revents=0,0 wrong
poll nval: -1 Function not implemented nval=0 revents=0 fast
poll other bits: -1 Function not implemented revents=0
ppoll mixed: -1 Function not implemented revents=0,0,0,0
(ppoll none, nval, other bits: the same)
epoll: yes cloexec=0
ctl add: 0
ctl add again: 0
wait: 1 events=1 data=ffffffff0000000e
ctl mod: 0
wait mod: 1 data=ffffffff0000000e
ctl del: 0
ctl del again: 44
ctl bad op: 28
ctl not epoll: 28
many: 64 distinct=64
pwait: 0 handler=0 slow blocked=1
```

The same probe's signal lines on -29 against slicc-kernel 1.92.0 (before slicc-kernel#596) show what the 1.93.0 cases catch: `rt thread=0`, `rt child=0`, `rt exec=0` (signal 40's mask bit lost), and `r29 bothterm` exits 143 without bash's "Terminated".

## Known kernel limit, not a -28 regression: the window (slicc-kernel#561)

r28w's two "window" lines: a child sends SIGUSR1 while the parent busy-loops 400 ms without kernel calls, then the parent waits in `pselect` on an idle pipe for 10 s. On slicc-kernel 1.77.0, 1.88.0 and #551 @2937137 the handler runs at the start of that call (0.00 s) and the wait still sleeps 10 s: `window: arrived_before_wait handler=0; pselect 0 handler=1 slow`, the same with a mask. It's the kernel's, it affects -27 equally (-27 exposes every signal that arrives during computation, the -28 fallback only the instructions between its `sigmask_set` and `poll_oneoff`), and slicc-kernel#567 fixes it: on c0869d4 both lines are `pselect -1 EINTR handler=1 fast`, which `R28_WINDOW=1` asserts. slicc-kernel 1.91.0 ships #567; the -28 cert runs on it with `R28_WINDOW=1` (both lines `pselect -1 EINTR handler=1 fast` in all five variants, 2026-10-15).

## Fallback check: -27 and -28 with neither import (slicc-kernel 1.77.0), 2026-10-14

r28w without its ppoll and sigwait cases, on the published -27 and on -28 (a674b53d…). The gpg-agent pattern gives the same result on both kernels' worth of libc; -28 only adds a working sigsuspend and a mask that reads back:

```text
-27: pselect pending: 0 handler=1 slow still_blocked=0     -28: … still_blocked=1
-27: sigsuspend: 28 handler=0 fast still_blocked=0         -28: sigsuspend: -1 EINTR handler=1 fast still_blocked=1
both: agent HUP: -1 EINTR handler=1 fast
both: agent TERM: -1 EINTR handler=1 fast
both: agent rounds: 8/8
```

## -28 at 2f4352f7 (masks, no masked wait): blocked signals are stranded (r28w)

`r28w` without its `ppoll` case, against the libc of homescoop#317 at 2f4352f7 (masks through `slicc.sigmask_set`, `pselect` ignoring its mask) on slicc-kernel `fix/wasix-sigmask` 8b52a64, 2026-10-14. gpg-agent's pattern never sees HUP or TERM (its 10 s wait times out, handler not run); `sigsuspend` returns the value EINVAL; `sigwait` "succeeds" with signal 9:

```text
pselect pending: 0 handler=0 slow still_blocked=1
sigsuspend: 28 handler=0 fast still_blocked=1
agent HUP: 0 handler=0 slow
agent TERM: 0 handler=0 slow
sigtimedwait: 28
sigwaitinfo: 28
sigwait: Success sig=9
```

## 2025.9.30-27: sigprocmask keeps no mask, sigpending fails (-28, slicc-kernel #460)

`run-modes.mjs --tarball ai-ecoverse-wasix-sysroot-2025.9.30-27.tgz --probe r28 --kernel-dir <slicc-kernel 1.77.0>`, 2026-10-14: FAIL. WASIX's `pthread_sigmask` returned 0 without storing the mask or writing `*old`; `sigpending` returned EINVAL as its result (not -1 with errno), and the bad-`how` check was missing:

```text
start: mask=- pending=-1 Success
blocked: usr1=1 pending=-1 Success mask=-
kill/stop: mask=-
old: - now=-
bad how: Success
child: mask=-
```

## 2025.9.30-26: utimensat(NULL) sets the times to 1970; CPU times are the wall clock (-27, homescoop#294)

`run-modes.mjs --tarball ai-ecoverse-wasix-sysroot-2025.9.30-26.tgz --probe r27 --kernel-dir <slicc-kernel 1.71.1>`, 2026-10-13: FAIL.

```text
+   'utimensat NULL: r=0 errno=0 mtime=other',          (0: 1970)
+   'utimensat NOW,NOW: r=-1 errno=Success mtime=kept',
+   'utimensat 5,OMIT: r=-1 errno=Success mtime=kept',
+   'futimens OMIT,NOW: r=-1 errno=EINVAL mtime=kept',
+   'utimes NULL: r=0 errno=0 mtime=other',
```

wasix-python 3.14.2-16: `os.utime(p)` and `pathlib.Path(p).touch()` leave mtime 0. xcuw's C probe on -26: `times=1791890215325000000 utime=325000 stime=1791890215 cutime=325000 cstime=1791890215`, `getrusage utime=1791890215.326704334000 stime=1791890215.326704334000`.


## 2025.9.30-25: an empty path is the current directory (-26, homescoop#281)

`run-modes.mjs --tarball ai-ecoverse-wasix-sysroot-2025.9.30-25.tgz --probe r26 --kernel-dir <slicc-kernel 1.71.1>`, 2026-10-13: FAIL. The kernel's `*at(dirfd, "")` are already ENOENT, but libc turns `""` into the cwd first:

```text
+   'open: 0',
+   'stat: 0',
+   'access: 0',
+   'mkdir: EEXIST',
+   'unlink: EISDIR',
+   'chmod: 0',
+   'opendir: 0',
+   'fstatat AT_EMPTY_PATH: ENOENT same=0',
```

-26 on slicc-kernel 1.69.0 (before #404) fails only the dirfd forms (`fstatat dirfd: 0`, `openat dirfd: 0`, `mkdirat dirfd: EEXIST`): those are the kernel's.

## 2025.9.30-24: access() says yes where open() says no (-25, slicc-kernel K3(b))

`R25_USERS=enforce run-modes.mjs --tarball ai-ecoverse-wasix-sysroot-2025.9.30-24.tgz --probe r25 --kernel-dir <slicc-kernel 1.63.0>`, 2026-10-11: FAIL. As user cone, `access(priv, R_OK)` is 0 while `open(priv, O_RDONLY)` is EACCES; `ro W`, `rw W`, `ro X` and `dirfd priv R` are all 0; `eaccess` does not exist; `AT_EACCESS` is 0, so root after `seteuid(1000)` gets 0 for the effective check; `faccessat(AT_SYMLINK_NOFOLLOW)` is EINVAL; and `linkat` passes flags 0x1 and 0x400 to the kernel (EPERM on the root file system) instead of EINVAL:

```text
cone: ro W: 0   rw W: 0   ro X: 0   priv R: 0   dirfd priv R: 0   link follow R: 0
cone: eaccess priv R: missing   link nofollow R: EINVAL   open priv RDONLY: EACCES
root: effective priv R: missing   effective at priv R: 0   linkat flag 0x400: EPERM
```

## 2025.9.30-23: `linkat` with `AT_FDCWD` on both sides is ENOENT (-24)

`run-modes.mjs --tarball ai-ecoverse-wasix-sysroot-2025.9.30-23.tgz --probe r24link --kernel-dir <slicc-kernel 1.59.0>`, default and `--variant ehpic`, 2026-10-11: both FAIL. On a tmpfs mount `link()` and `linkat` with a directory fd work, but every `linkat(AT_FDCWD, …, AT_FDCWD, …)` hands the kernel the new path as the old one:

```text
+   'linkat cwd rel: -1 ENOENT',
-   'linkat cwd rel: 0 file same=1',
+   'linkat cwd abs: -1 ENOENT',
-   'linkat cwd abs: 0 file same=1',
+   'linkat follow: -1 ENOENT',
-   'linkat follow: 0 file same=1',
+   'nlink=4',
-   'nlink=7',
```

## 2025.9.30-23: chown is ENOSYS and stat shows the caller (-24, slicc-kernel K3)

`R24_USERS=enforce run-modes.mjs --tarball ai-ecoverse-wasix-sysroot-2025.9.30-23.tgz --probe r24 --kernel-dir <slicc-kernel feat/users-k3a-drivers 5600e81>`, default and `--variant ehpic`, 2026-10-11: both FAIL. The kernel keeps owners, but -23 never asks for them: chown to a real id is upstream's ENOSYS, a bad `fchownat` flag is accepted, and stat shows root's own 0:0:

```text
+   'chown: -1 ENOSYS owner=0:0',
-   'chown: 0 owner=1000:1000',
+   'fchown: 0 owner=0:0',
-   'fchown: 0 owner=0:1000',
+   'fchownat badflag: 0',
-   'fchownat badflag: -1 EINVAL',
+   'missing: -1 ENOSYS',
-   'missing: -1 ENOENT',
```

## 2025.9.30-22: Linux window-size ioctl numbers are EINVAL (-23, homescoop#250)

`run-modes.mjs --tarball ai-ecoverse-wasix-sysroot-2025.9.30-22.tgz --probe r23` (sha256 806fbe66…), default and `--variant ehpic`, slicc-kernel 1.48.0 Node entry, 2026-10-11: both FAIL. WASIX's 0x101/0x102 answer per fd; Linux's 0x5413/0x5414 fall through to `ioctl`'s default branch everywhere:

```text
+   'tty linux: get=EINVAL 0x0 set=EINVAL',
-   'tty linux: get=ok 100x30 set=ok',
+   'stdin pipe linux: get=EINVAL 0x0 set=EINVAL',
-   'stdin pipe linux: get=ENOTTY 0x0 set=ENOTTY',
+   'file linux: get=EINVAL 0x0 set=EINVAL',
-   'file linux: get=ENOTTY 0x0 set=ENOTTY',
+   'closed linux: get=EINVAL 0x0 set=EINVAL',
-   'closed linux: get=EBADF 0x0 set=EBADF',
```

## 2025.9.30-22: no fork in the PIC variants (-23, homescoop#253)

`run-modes.mjs --tarball ai-ecoverse-wasix-sysroot-2025.9.30-22.tgz --probe r23fork --variant ehpic`, 2026-10-11: the probe does not link.

```text
wasm-ld: error: …/r23fork.c.0.o: undefined symbol: fork
wasm-ld: error: …/r23fork.c.0.o: undefined symbol: _Fork
```

`llvm-nm --defined-only` on -22's `sysroot-ehpic` and `sysroot-exnref-ehpic` `libc.a`: `fork.o` and `_Fork.o` are empty. The default variant (`sysroot-exnref-eh`, static) passes on -22 too: it has had fork since -14.

## 2025.9.30-21: no libc generation marker, exported itimer helper (-22)

`run-modes.mjs --tarball ai-ecoverse-wasix-sysroot-2025.9.30-21.tgz --probe r22`, default and `--variant ehpic`, 2026-10-11: both FAIL with `slicc.libc custom section: undefined`. Nothing in a -21 (or older) program tells the kernel which libc it has. And wasix-python 3.14.2-15, a dynamic-main on -21, exports `__homescoop_itimer_real_left` (next to `getitimer`, `setitimer`).

# Negative proof (wasix-sysroot 2025.9.30-17)

**Date:** 2026-10-10

`node packages/wasix-sysroot/test/run-modes.mjs --tarball <2025.9.30-16 package.tgz>`
(cert/meta.json `"slicc_fs": true`).

## Kernel without slicc_fs (1.34.1)

The imports answer ENOSYS, so the strict run fails at once:

```text
FAIL test/modes.mjs
AssertionError [ERR_ASSERTION]: the kernel has no slicc_fs imports:
slicc_fs absent
```

The same program still exits 0 there with upstream behaviour: modes
unchanged, `stat` mode bits 000, `chmod` a no-op.

## libc umask probe returning 0

An earlier draft of `patches/posix.c` restored the umask into the variable
it returned, so every fresh create used umask 0. On a slicc_fs kernel
(slicc-kernel main 01ffe70, the code released as 1.35.1):

```text
-   grp: '640',      +   grp: '666',
-   sub: '755',      +   sub: '777',
```

## Create cost of -16

-16 made every `open(O_CREAT)` ask the kernel four extra times (an
`fstatat` to see whether the file was fresh, a `umask(0)`/`umask(old)`
pair, `fd_chmod`). Its cert measured +53% on 1.35.1 (332 → 508 ms per
2000 creates) and +36% on 1.34.1. -17 caches the umask, uses `O_EXCL` to
detect a fresh create, and skips the chmod when the kernel's own create
mode is already right. `test/run-bench.mjs`, 10 interleaved rounds × 2000,
medians against the published -15:

| case | 1.35.1 -15 | 1.35.1 -17 | 1.34.1 -15 | 1.34.1 -17 |
| --- | --- | --- | --- | --- |
| fresh 0644 | 304.1 | 305.1 (+0.3%) | 296.1 | 299.3 (+1.1%) |
| fresh 0600 | 289.4 | 322.4 (+11.4%) | 291.8 | 280.4 (−3.9%) |
| existing 0600 | 189.6 | 218.1 (+15.1%) | 195.1 | 198.7 (+1.8%) |
| mkdir 0700 | 164.8 | 213.8 (+29.7%) | 160.9 | 159.4 (−0.9%) |

## 2025.9.30-18 (`run-modes.mjs --probe r18`), slicc-kernel 1.41.3 and 1.42.0 Node entry

The published 2025.9.30-17 under `timeout 20`: ENOSYS (52) for every select with exceptfds and for the sub-second select (no wait), a lexical cwd after `chdir("..")` from the symlink, UTC for every TZ, and then a hang in `socketpair(SOCK_STREAM|SOCK_NONBLOCK|SOCK_CLOEXEC)` (killed at 20 s, rc 124):

```
select data: n=-1 r=0 e=0 errno=52
select empty: n=-1 errno=52 waited=no
pselect except only: n=-1 e=0 errno=52 waited=no
chdir ln/..: rc=0,0 cwd=r18/q f=No such file or directory deep=0
tz UTC 2026-01: gmtoff=0 isdst=0 12:00 UTC mktime=ok
tz EST5EDT,M3.2.0,M11.1.0 2026-01: gmtoff=0 isdst=0 12:00 UTC mktime=ok
tz EST5EDT,M3.2.0,M11.1.0 2026-07: gmtoff=0 isdst=0 12:00 UTC mktime=ok
tz CET-1CEST,M3.5.0,M10.5.0/3 2026-07: gmtoff=0 isdst=0 12:00 UTC mktime=ok
tz <+0530>-5:30 2026-03: gmtoff=0 isdst=0 12:00 UTC mktime=ok
```

On slicc-kernel 1.35.1, -18 passes everything but socketpair (that kernel has no `sock_pair`: ENOSYS).

The sigaction lines, with `sockets()` skipped so -17 gets past the hang (1.41.3): `SA_RESETHAND` is ignored, so the handler is still installed after it runs.

```
sigaction resethand: hits=1 reset=0
sigaction ignore: survived
sigaction kill handler: hits=1
```

## 2025.9.30-19 (`run-modes.mjs --probe r19`), slicc-kernel 1.41.3 Node entry

The published 2025.9.30-18. The probe builds with wasixcc's default variant.

```text
raise: rc=71 hits=0
pthread_kill self: rc=71 hits=0
setitimer virtual/prof: 0 Success 0 Success vtalrm=0 prof=0 alrm=0
getitimer: rc=28 left=off old=off after-cancel=0
alarm returns: 0 0
alarm 1: fired=off count=0
setitimer 200+100ms: ticks=3..6 after-cancel=0
nanosleep timer: rc=0 errno=Success rem=off alrm=0
```

- **`raise` / `pthread_kill(pthread_self())`:** use `thread_signal` with a tid the kernel does not deliver to, and return its WASI errno as the result.
- **`setitimer(ITIMER_VIRTUAL/PROF)`:** "succeeds". On the variants with wasix-python's patch it armed a wall-clock SIGALRM, which the first -19 build did too (the cert's gate).
- **`getitimer`:** returns EINVAL (28) as a value.
- **`alarm(1)`:** has interval 0, which cancels the timer.
- **`nanosleep`:** the same one-shot timer never fires, so the sleep runs out and reports success.
- **`kill -USR1` from bash:** a `nanosleep` it cut short also reported success (rc 0, slept 514 ms of 3 s), and an interrupted `sleep(3)` returned 3.

-19 passes r19 on 1.35.1, 1.41.3 and 1.42.2. With `R19_SIGSTATE=1` it also passes on slicc-kernel#260 (9ae912a), where `/proc/<pid>/status` of `r19 hold` shows `SigIgn: 0000000000000806` (INT and QUIT from bash's background job, plus USR2) and `SigCgt: 0000000000006200` (USR1, ALRM, TERM).

-19's second build (690c496b) zeroed `*rmtp` before reading `*rqtp` on the EINTR path, which the PIC variants take. With `rqtp == rmtp` (`sleep()`, `nanosleep(&ts, &ts)`):
- `sleep(3)` interrupted at 0.5 s returned 0;
- an aliased 2 s nanosleep kept rem 0;
- the EINTR retry loop for 1 s ended after 201 ms.

The `nanosleep aliased` and `nanosleep loop 1s` lines and `--variant ehpic` cover it. On -18, `--variant ehpic` differs from the default (its libc had wasix-python's alarm patch): `alarm 1: fired=off count=2`.


## 2025.9.30-20 (`run-modes.mjs --probe r20`), slicc-kernel 1.44.0 (K1)

- **-18 and -19 don't compile the probe.** Their `unistd.h` hides `getresuid`, `getresgid`, `getgroups` and `setresuid`, and every process is uid 1000 `user` with home `/home/user`, root or not.
- **-20 on slicc-kernel 1.42.2 (no K1)** shows the documented failure, with no fallback:

```text
ids: uid=-1 euid=-1 gid=-1 egid=-1 res=-1:-1/…
groups: n=-1 m=-1 small=-2 errno=0
pwuid: - - -
grgid: -
pwnam root: uid=-1 dir=-
user setuid0: -1 errno=Function not implemented
user setgroups: -1 errno=Function not implemented
```

## 2025.9.30-20 `%Z` (`run-modes.mjs --probe tzname`), slicc-kernel 1.44.0

The published 2025.9.30-19. Every `tm_zone` that is not one of musl's own pointers printed `""`:

```text
+   'copy EST: []',
+   'copy EDT: []',
+   'copy UTC: []',
+   'tzif jan copy: []',
+   'tzif jul copy: []',
```

That is what CPython's `time.strftime('%Z', time.localtime())` returned on wasix-python 3.14.2-13 CI round 2.

## 2025.9.30-21 (`run-modes.mjs --probe r21`), slicc-kernel#289 (`fix/wasix-termios` d4be71a)

The published 2025.9.30-20 on the same kernel. `cfmakeraw` stays half raw: ISIG and IEXTEN on, `VMIN` 0, OPOST already off in cooked mode. ^C raises SIGINT, and the read fails:

```text
+   'cooked: ICANON=1 ECHO=1 ISIG=1 OPOST=0',
+   'raw: set=ok ICANON=0 ECHO=0 ISIG=1 IEXTEN=1 OPOST=0 ICRNL=0 VMIN=0',
+   'read: n=-1,1 bytes=0,113 sigints=1',
+   'restored: ICANON=1 ECHO=1 ISIG=1 OPOST=0',
```

On older kernels `TIOCGWINSZ` on a pipe or a file also answered 80x24 (#279; that kernel half is in #289).

### -21 file types (`--probe fifo`), slicc-kernel #307 (`fix/pipe-fifo` cd2da91)

The published 2025.9.30-20 on #307. -20 dropped `fd_mode`'s type bits and kept only the permissions, so a pipe stays typeless:

```text
+   'stdin pipe: fifo=0 sock=0 reg=0 dir=0 lnk=0 chr=0 fmt=0',
+   'pipe(): fifo=0 sock=0 reg=0 dir=0 lnk=0 chr=0 fmt=0'
```

