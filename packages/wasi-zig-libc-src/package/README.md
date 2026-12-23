# @ai-ecoverse/wasi-zig-libc-src

The C sources of Zig 0.17.1's wasi-libc, for `@ai-ecoverse/wasi-zig` in slicc.

`zig cc` compiles them when a program needs more than the baseline CPU, for
example `-mcpu=generic+simd128`, or threads. For the baseline, wasi-zig brings
its libc ready-made and doesn't need this package.

wasi-zig installs this package by itself since 0.17.1-2. The versions must
match, so don't install or update it alone.

Licenses: wasi-libc is MIT / Apache-2.0 / Apache-2.0 WITH LLVM-exception
(lib/libc/wasi/LICENSE*); musl is MIT (lib/libc/musl/COPYRIGHT); Zig is MIT
(LICENSE).
