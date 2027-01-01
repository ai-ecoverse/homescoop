# @ai-ecoverse/wasi-zig (with LLVM 22)

Zig 0.17.1 for slicc, built for wasm32-wasi with LLVM 22.1.8, clang and lld.

## Coming from Zig 0.16

To go back to Zig 0.16, install its last release:

    pnpm add -g @ai-ecoverse/wasi-zig@0.16.0-25

With it, `zig cc` works for the baseline CPU only, not with
`-mcpu=generic+simd128` or threads.

Code written for 0.16 may need changes before it compiles. For example,
`@cImport` is gone: use `zig translate-c`, or `b.addTranslateC` in build.zig.

**`@bitCast` on arrays and vectors can give a different result than before,
without a compile error.** Check those by hand.

[Zig's release notes](https://ziglang.org/download/0.17.0/release-notes.html)
list all changes.

## What works

- `zig build-exe` / `run` / `test` / `build`, `-ofmt=c`, all optimize modes,
  with LLVM's optimizer for ReleaseFast / ReleaseSmall / ReleaseSafe.
- `zig init` names the project after the directory you run it in. If it can't
  tell which directory that is, the name is `foo`.
- `zig cc` / `zig c++` for wasm32-wasi. wasi-libc, libc++ and Zig's runtimes
  (compiler_rt, ubsan_rt, zigc) ship prebuilt for the baseline CPU; another
  CPU or mode (e.g. `-mcpu=generic+simd128`) builds wasi-libc from its C
  sources, which are installed with zig. The first such build takes a few
  minutes, once, because it compiles the C library; later ones reuse it.
- Backends: Debug builds of pure-Zig wasm32 code use Zig's self-hosted wasm
  backend (fast compiles, as in the no-LLVM package); Release modes, programs
  that link libc and C/C++ sources use LLVM. `-fllvm` / `-fno-llvm` (or
  `.use_llvm` on a compile step) override that per build.
- Targets: wasm32 / wasm64 only (the LLVM inside has the WebAssembly target);
  clang's resource headers are trimmed to the ones wasm uses.
- Runs with real threads under slicc (LLVM's thread pool, wasi-threads).
- `zig translate-c` works. The first use compiles the translate-c tool into
  the cache, which takes a while.
- `zig c++` for wasm32-wasi compiles with `-fno-exceptions` by default
  (since 0.16.0-18, homescoop#1062): the bundled libc++ has no exception
  support, as with wasi-sdk's clang. So code with `throw` or `try` doesn't
  compile ("cannot use 'throw' with exceptions disabled"), and an exception
  libc++ itself throws (`std::map::at` out of range, a failed `new`) aborts
  the program. `-fexceptions` turns them back on, and the link then fails
  (`__cxa_throw` undefined).

## Paths in the C and C++ programs you build

In SLICC, a C or C++ program built with 0.17.1-5 or later treats `/name` and
`name` as two different files, as on Linux, and `getcwd` is the folder it runs
in. Build older ones again to get that. Zig programs without libc don't need it.

If you ship the program as a command of a package, give that command
`"preopenRoot": true` in its `package.json`. Without it SLICC doesn't grant `/`,
and the program follows upstream's rules: `/name` is `name` in the working
directory, and `getcwd` is `/`.

Elsewhere the program behaves as one from upstream's Zig, with one exception:
if the host grants `/` first and then `.`, as `wasmtime --dir / --dir .` does,
`/name` is the file in `/` there too. Such a host doesn't say where `.` is, so
`getcwd` fails unless `PWD` names that folder.

LLVM is Apache-2.0 WITH LLVM-exception (LICENSE-LLVM.TXT); Zig is MIT (LICENSE).
