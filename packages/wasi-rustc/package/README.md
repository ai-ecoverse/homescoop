# @ai-ecoverse/wasi-rustc

`rustc` 1.101.0 (LLVM-in-wasm) for **slicc**. Host: `wasm32-wasip1-threads`.
Default compile target: **wasm32-wasip1**.

- `rustc --version`, `rustc -vV` (LLVM 22.1.8), `rustc hello.rs -o hello.wasm`,
  `-O`, `std::fs` / `std::env` / `std::process::exit`, `--extern` crates.
- Linker: LLD inside `rustc.wasm` (no separate `rust-lld`).
- Proc macros run as child processes (WASIX `proc_spawn3`), so derives work
  under `@ai-ecoverse/wasi-cargo`.
- Compile errors exit with status 1.

Built by homescoop's ladder from `rustc-1.101.0-src.tar.xz` with the patches in
the recipe, against `@ai-ecoverse/wasi-llvm` 22.1.8 and wasi-sdk 35.

## Layout

- `bin/rustc`: shell driver (adds `--sysroot` and `--target`, keeps PATH)
- `bin/rustc.wasm`: the compiler (wasip1-threads host), without its `name`
  section; `@ai-ecoverse/wasi-rustc-names` has the function names for
  `SLICC_WASM_BACKTRACE`
- `lib/rustlib/wasm32-wasip1/`: std/core/alloc and the self-contained crt

## Paths in the programs you build

In SLICC, a program built with 1.98.1-12 or later treats `/name` and `name` as
two different files, as on Linux, and `std::env::current_dir()` is the folder it
runs in. Programs built with an older version still open `name` in the working
directory for `/name`, so build them again. Do the same with programs built with
1.98.1-12: they can lose their first change to an absolute folder (homescoop#3202).

If you ship the program as a command of a package, give that command
`"preopenRoot": true` in its `package.json`. Without it SLICC doesn't grant `/`,
and the program follows upstream's rules: `/name` is `name` in the working
directory, and `current_dir()` is `/`.

Elsewhere the program behaves as one from upstream's rustc, with one exception:
if the host grants `/` first and then `.`, as `wasmtime --dir / --dir .` does,
`/name` is the file in `/` there too. Such a host doesn't say where `.` is, so
`current_dir()` fails unless `PWD` names that folder; it never answers with the
wrong one.

## Starting other programs

`std::process::Command` fails in the programs you build with "operation not
supported on this platform", as on every WASI host. Build scripts and proc
macros can start programs, from 1.101.0-2 with `@ai-ecoverse/wasi-cargo`
0.102.0-2: Cargo links `slicc-process.o`, in
`lib/rustlib/wasm32-wasip1/lib/self-contained/`, into them. Such a program runs
only in SLICC.

## Environment

- `RUST_MIN_STACK=16777216` (set by the package: LLVM needs a large stack)

## LTO

`-C lto=fat` and `-C lto=thin` (Cargo's `lto = true` / `"fat"` / `"thin"`) aren't available: rustc.wasm's LLVM (wasi-llvm 22) can't read the standard library's bitcode, which Rust's LLVM 23 wrote, so rustc says so and stops (homescoop#1237). An rlib with `-C lto` builds as
before: it reads no upstream bitcode (1.98.1-9, homescoop#1464). The refusal
comes before any output is written, so a refused build (say `--crate-type
rlib,cdylib`) leaves nothing behind (1.98.1-10, homescoop#1543). Local
ThinLTO, the default, works.

If a project's `Cargo.toml` turns LTO on, turn it off for the build:
`CARGO_PROFILE_RELEASE_LTO=off cargo build --release`.

