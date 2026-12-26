# @ai-ecoverse/wasi-ftlc

[FTLC](https://rysana.com/ftlc), Rysana's C and C++ compiler, as a WASI
preview1 command for SLICC: `ftlc`. It compiles and links in one step, has its
own C and C++ standard library built in, and needs no other package.

```sh
pnpm add -g @ai-ecoverse/wasi-ftlc

ftlc hello.c && ./a.out
ftlc -std=c++23 -O3 main.cpp util.cpp -o main && ./main
ftlc -c util.c -o util.o && ftlc main.c util.o -o main
```

**Use this package instead of FTLC's installer.** `curl -fsSL https://ftlc.sh | bash`
stops in SLICC with `no ftlc for this machine (wasm32) yet`: Rysana publishes
binaries for Linux and macOS only.

The programs it makes are WASI preview1 modules, and SLICC runs them by path
like any other program. They need an engine with SIMD, tail calls (`-O3`) and,
for `longjmp`, wasm exception handling.

`bin/ftlc.wasm` is FTLC `0.4.23`, built by homescoop from the release source
with FTLC's own release binary, for FTLC's target `wasm32-wasi`. The build
checks that `ftlc.wasm` compiles its own source to the same file. Upstream
calls this target experimental.

One patch, to the runtime in `ftlc` and in every program it compiles: `/name`
is the file in `/`, and relative names start at the real working directory,
whatever `PWD` says. Upstream's WASI runtime opens the working directory's
file for `/name` and follows a stale `PWD`.

What FTLC leaves out for WebAssembly:

- `ftlc run`, `ftlc upgrade`, `-S`, `--diff-opt` and `.S` files; `-g` writes no
  debug information;
- in your programs: processes, pipes and sockets (a compile error) and threads
  (`pthread_create` returns `EAGAIN`);
- `long double` has `double`'s precision, and `long` and `size_t` are 8 bytes
  while pointers are 4.

[FTLC's documentation](https://github.com/rysana-os/ftlc/tree/0.4.23/docs) has
the options and [the WebAssembly target's limits](https://github.com/rysana-os/ftlc/blob/0.4.23/docs/targets/wasm.md).

MIT; see `LICENSE` and `THIRD-PARTY-NOTICES.md`. Programs you compile carry no
notice or other condition of FTLC's licence.
