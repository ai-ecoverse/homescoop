# @ai-ecoverse/wasi-cargo

Cargo 0.102 (Rust 1.101.0) for SLICC's WASI realm. It uses the installed
`@ai-ecoverse/wasi-rustc` driver and targets `wasm32-wasip1`.

- **Registry access.** crates.io dependencies come through the realm's HTTP
  proxy, the one `https_proxy` names, over the sparse index. The proxy does
  TLS, so Cargo needs none. Index files and crates are fetched over 6
  connections at once (`CARGO_HTTP_MAX_CONNECTIONS` changes the count). Without
  a proxy, use `--offline` with vendored or path dependencies.
- **Proc macros.** Derives such as serde, clap and thiserror need wasi-rustc
  1.98.1-1 or later, which runs proc macros as child processes.
- **Build scripts and proc macros can start programs,** from 0.102.0-2 with
  wasi-rustc 1.101.0-2 or later. libc, num-traits, rustversion and many other
  crates run `rustc --version` when they are built. The programs you build
  can't start others: `std::process::Command` is unsupported on WASI.
- **C and C++ code in crates** (SQLite, zstd, ring) needs a compiler:
  `npm install -g @ai-ecoverse/wasm-clang`. Cargo tells build scripts to use its
  `cc` and `c++`. To use another one, set `CC` or `CXX`, or one of the names the
  `cc` crate knows, such as `CC_wasm32_wasip1`, in the environment or in the
  `[env]` table of `.cargo/config.toml`.
- **`cargo test`** builds and runs unit and integration tests with
  wasi-rustc 1.98.1-5 or later (1.98.1-4's wasm32-wasip1 libc lacked the
  pthread stubs libtest links, homescoop#1043). Doc tests need `rustdoc`,
  which isn't packaged: `cargo test` skips them with
  `warning: doc tests skipped: rustdoc isn't available in slicc` and exits
  with the status of the tests that ran, and `cargo test --doc` and
  `cargo doc` fail with that reason (since 0.99.0-5, homescoop#1463), as
  does `cargo rustdoc` (since 0.99.0-6, homescoop#1540).
- **`/Cargo.toml`.** Cargo looks for a workspace in every parent folder, `/`
  included. A `/Cargo.toml` you may not read stops it in your projects; an empty
  `[workspace]` table in the project's `Cargo.toml` ends that search.
- **Git dependencies** need the `git` command:
  `npm install -g @ai-ecoverse/wasm-git`. Cargo fetches with it, as on other
  systems.
- **Unsupported on WASI.** `cargo fix` needs a local network port, so it stops
  with that reason.
- **Git repositories.** `cargo package` and builds read the repository you are in,
  packed or not. `cargo package` stores every file as 0644: programs here can't
  see whether a file is executable.
- **Untested.** `cargo search`, `publish`, `login`, `owner` and `yank` use
  the same proxy client.

Builds run one job at a time: the package sets `CARGO_BUILD_JOBS=1`, because
WASI std cannot query host CPU parallelism. If the machine has the memory, use
`cargo build -j 4`: a build of 38 crates took less than half the time and about
1.2 GB more memory. `-j 8` was no faster. In Safari and the Mac app, more than
four jobs need slicc-kernel 1.232.2 or newer. Before slicc-kernel 1.230.7 a
build can stop with `Bad address (os error 21)`, rarely; run it again.

The package disables incremental compilation because the realm filesystem
does not provide the file locks rustc requires. It also sets
`CARGO_BUILD_TARGET=wasm32-wasip1`.

Cargo runs the installed `@ai-ecoverse/wasi-rustc` driver found on `PATH`.
It needs wasi-rustc 1.98.1 or later: the 1.83 compiler panicked on
`rustc -vV`, which Cargo runs to probe the compiler.

The package sets `CARGO` to its installed Bash driver, which Cargo uses for
subprocesses. Its WASIX Command bridge sends captured child stdin to
`/dev/null`, so rustc probes do not wait on a live terminal.
