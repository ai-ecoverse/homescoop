# @ai-ecoverse/wasi-zig-libc-src

The C sources of Zig 0.17.1's wasi-libc, for `@ai-ecoverse/wasi-zig` in slicc.

`zig cc` compiles them when a program needs more than the baseline CPU, for
example `-mcpu=generic+simd128`, or threads. For the baseline, wasi-zig brings
its libc ready-made and doesn't need this package.

wasi-zig installs this package by itself since 0.17.1-2. The versions must
match, so don't install or update it alone.

Since 0.17.1-3 four files differ from Zig's: `preopens.c` has homescoop's path
lookup (Apache-2.0), which also replaces `getcwd.c` and `chdir.c`, and `posix.c`
keeps its error. wasi-zig's README says what that means for your programs.

Licenses: wasi-libc is MIT / Apache-2.0 / Apache-2.0 WITH LLVM-exception
(lib/libc/wasi/LICENSE*); musl is MIT (lib/libc/musl/COPYRIGHT); Zig is MIT
(LICENSE).
