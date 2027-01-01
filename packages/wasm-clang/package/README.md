# @ai-ecoverse/wasm-clang

Clang/LLD 24 for the slicc wasm realm, linked in CI from
`@ai-ecoverse/llvm-emscripten` (llvm-project b158b0ae compiled by the patched
emscripten 6.0.9 tree) against current libslicc (`Module.sliccKernel` spawn,
kernel credentials) with `ENVIRONMENT=web,worker,node`.

**Since 24.0.0-30**, your programs link wasix-sysroot 2025.9.30-57. Rebuild a program to get the fixes:

- A forked child gets its own random numbers from `arc4random` and `arc4random_buf`. If your program forks and uses random numbers, build it again.
- `sem_wait` and `sem_timedwait` return `EINTR` after a signal handler without `SA_RESTART`, and `sem_timedwait` and `pthread_cond_timedwait` end when the time is already up.
- `raise` and `pthread_kill` reach the thread they name.
- `SHUT_RD`, `SHUT_WR` and `SHUT_RDWR` are 0, 1 and 2, as on Linux, so `shutdown(fd, 1)` closes the writing side. A file that declares `shutdown` itself before it includes `<sys/socket.h>` no longer compiles ("static declaration follows non-static"). Leave the declaration out, or put it after the header. If a `configure` script causes it, pass `ac_cv_func_shutdown=yes`.
- `sigaction` refuses `SIGKILL` and `SIGSTOP` with `EINVAL`, and `_POSIX_SEMAPHORES` is defined.
- `getpgrp`, `getpgid` and `tcgetpgrp` give the real process groups, and `inet_addr` is back.
- Abstract Unix sockets work on slicc-kernel 1.227.0 or later, and `ttyname` gives the terminal's real name on 1.229.5 or later.

Plain `clang` and `clang++` find headers and libraries too. See **Plain clang** below.

**Since 24.0.0-29**, your programs link wasix-sysroot 2025.9.30-50. Rebuild a program to get the fixes:

- `kill` and `killpg` return -1 and set `errno` when no signal was sent. Before, they returned the error number, so `kill(pid, 0) == -1` was never true and a process that had ended looked as if it was still running.
- `waitpid(-1, &status, WNOHANG)` returns 0 while your child processes are still running. Before, it failed with `ECHILD`.
- `wait3` and `wait4` set the right `errno`. `sigqueue` and `sigaltstack` aren't supported, and now fail with `ENOSYS`.

`kill` on your own child that has ended but that you haven't waited for yet succeeds, as on Linux, from slicc-kernel 1.224.1. Older kernels answer `ESRCH`.

**Since 24.0.0-28**, your programs link wasix-sysroot 2025.9.30-49 or later (before: -38). A program that calls `system()`, or `posix_spawn` with attributes, needs slicc-kernel 1.195.29 or later to run. On an older kernel these calls fail with `ENOSYS`. Rebuild a program to get the fixes:

- `execv`, `execl`, `system()` and `popen` give the new program your current environment. Before, `execv` and `execl` passed the one your program had started with, so a variable removed with `unsetenv` came back, and `system()` passed none.
- `posix_spawn` passes its attributes on: a new session, a process group, a signal mask.
- `malloc` uses the program's initial memory, and a thread can fill memory another thread has just allocated without a trap.
- `iconv`, `qsort` and `regcomp` are musl's current code, with the fix for CVE-2025-26519 in `iconv`.
- `pselect` and `ppoll` without a timeout end when a signal arrives that their mask allows.
- `getaddrinfo` says `EAI_AGAIN` when the name server fails, not that the name doesn't exist.
- Relative paths keep working after a program closes or replaces descriptor 3, and `gethostname()` reads `/etc/hostname`.

[wasix-sysroot's README](https://www.npmjs.com/package/@ai-ecoverse/wasix-sysroot) has the whole list.

Companions:

- `@ai-ecoverse/wasix-sysroot` (`WASIXCC_SYSROOT_PREFIX`)
- `@ai-ecoverse/wasm-binaryen` (`wasm-opt` for fork Asyncify — on `PATH`)

## Drivers

`cc` / `gcc` / `c++` / `g++` / `wasixcc` / `wasix++` are `#!/bin/sh` scripts
(`slicc.commands` `{ "script": "bin/…" }`). Use them as the normal compilers —
no extra WASI/EH flags needed for typical builds.

- Target: `--target=wasm32-wasip1` (sysroot ships a real `lib/wasm32-wasip1`).
- C++ links `-lc++ -lc++abi -lunwind` (exnref exceptions, threads, iostream).
- When you compile C++ for wasix, don't keep objects with destructors in a
  function that calls `setjmp`. A `longjmp` back to that function destroys them
  too early, and they are destroyed again when the function ends. Move them into
  another function, or compile that file with `-Xclang -fexternc-nounwind`. With
  that flag, a C++ exception that is thrown through a C function is no longer
  caught.
- Output is a **WASI program** SLICC runs directly (no separate host wrapper).
- Executable link that imports `proc_fork` / `stack_checkpoint` runs
  `wasm-opt --asyncify` (from `@ai-ecoverse/wasm-binaryen`) automatically so
  **fork works** on the SLICC host. Plain programs skip asyncify.
- **`-shared`**: side module, `-nostdlib` (no libc) — resolve symbols against
  a PIE main that exports them.
- **PIE / dlopen main**: `cc -rdynamic …` or `cc -fPIC foo.c -o foo` (no
  `-shared`) → `-pie --export-all`, libc whole-archive, tag stubs. Then
  `dlopen("./libsq.so")` works.
- **CMake**: `CC=cc CXX=c++ cmake …` — Clang 24 is identified; `pthread.h`
  and the sysroot resolve under SLICC. Plain clang works as well (below).

- **Assembly**: for input that is only plain assembly (`.s`, `.asm`,
  or `-x assembler`), the driver leaves out the C flags clang ignores there
  (`-D_WASI_EMULATED_*`, `-pthread` when not linking, `-mthread-model`,
  `-fno-trapping-math`, `-fbracket-depth`, `-ftls-model`, `-fvisibility`), so
  `cc -Werror -c foo.s` works. `.S` and mixed C and assembly keep them.
- **No link, no link flags**: with `-fsyntax-only`, `-emit-ast` or
  `--analyze` (as with `-c`, `-S`, `-E` and `-M`), the driver leaves out its
  link libraries and `-Wl,` flags, so `cc -Werror -fsyntax-only foo.c`
  (configure and CMake checks, editors) works. A `.s` under `-fsyntax-only`
  still gets clang's own `'assembler' input unused`, as upstream clang does.
  `-###` and `-fdriver-only` keep them, since they show or check the full
  link plan.

## Plain clang

Since 24.0.0-30, `clang --target=wasm32-wasip1` and
`clang++ --target=wasm32-wasip1` build programs for SLICC without more flags,
with threads, C++ exceptions, `setjmp` and signal handlers as from `cc`:

```bash
make CC=clang CXX=clang++ CFLAGS=--target=wasm32-wasip1 CXXFLAGS=--target=wasm32-wasip1 LDFLAGS=--target=wasm32-wasip1
cmake -S . -B build -DCMAKE_C_COMPILER=clang -DCMAKE_CXX_COMPILER=clang++ \
  -DCMAKE_C_COMPILER_TARGET=wasm32-wasip1 -DCMAKE_CXX_COMPILER_TARGET=wasm32-wasip1
```

- **How:** they read `lib/config/wasm32-unknown-wasip1.cfg`, a clang
  configuration file with the flags `cc` passes.
- **When not:** with `--sysroot`, `-nostdlib`, `-nostartfiles`,
  `-nodefaultlibs`, `-nostdinc`, `-ffreestanding`, `--config` or
  `--no-default-config` nothing is added, and clang works as before.
- **Use `cc` and `c++`** for programs that call `fork`, which need a step after
  the link, and for `-shared`, `-rdynamic` and `-fPIC`. In a program from plain
  clang, `fork` fails with `ENOSYS`.

## One module for every tool

`bin/llvm.wasm` holds clang, lld, llvm-ar, llvm-nm, llvm-objcopy and
llvm-symbolizer, linked together so they share one copy of LLVM; the tool is
chosen by its name (argv[0]), or `llvm <tool> args…`. `bin/` ships a glue
**file** under every name emcc constructs under `LLVM_ROOT` (`clang`,
`clang++`, `lld`, `wasm-ld`, `ld.lld`, `llvm-ar`, `llvm-ranlib`, `llvm-nm`,
`llvm-objcopy`, `llvm-strip`, `llvm-symbolizer`): each is a byte-copy of
`bin/llvm`, which locates `llvm.wasm` beside it. `slicc.commands` covers the
same names plus `ar`, `ranlib`, `nm`, `strip` for PATH lookups.

**Not shipped** (emcc only needs these for `-g` / split-dwarf / coverage /
`emsize` / sourcemap demangle): `llvm-dwarfdump`, `llvm-dwp`,
`clang-scan-deps`, `llvm-profdata`, `llvm-cov`, `llvm-size`, `llvm-cxxfilt`.

```bash
cc hello.c -o hello
cc -fPIC -shared sq.c -o libsq.so
cc -rdynamic -fPIC dl.c -o dl   # PIE main exporting libc for dlopen
c++ -O2 t.cpp -o t              # iostream + exceptions + threads

CC=cc CXX=c++ cmake -S . -B build
cmake --build build
```

## Environment and paths

`bin/llvm` links `shims/slicc/slicc-env.js`: the tools' environment is only
what the kernel passes, with none of Emscripten's placeholders
(`USER=web_user`, `HOME=/home/web_user`, `PATH=/`). After `env -i`, clang has
no `PATH`, so it doesn't look for helpers such as `wasm-opt` in `/`.

The glue is linked with wasm-emscripten's package patches (0014: a path may
go through 40 symbolic links, as on Linux, and the 41st is `ELOOP`).

## Notices

`THIRD-PARTY-NOTICES.md` covers the Emscripten runtime, the wasix-sysroot
compiler-rt builtins, llvm-project's LLVM Support notices and homescoop's own
slicc shims (Apache-2.0).
