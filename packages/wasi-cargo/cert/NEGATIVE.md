# Negative proof (wasi-cargo)

## 0.99.0-3: the first CI-built release, on wasi-sdk 34 (#876)

**Date:** 2026-10-17. Under the cert lane's toolchain-refresh terms for #876, the NEGATIVE is the supply chain one, and the behaviour must be the same.

**Supply chain.**
- 0.99.0-2 (npm latest) came from a `wasi-rustc-stable.yml` artifact, packed and published by hand. It has no recipe, provenance or gitHead, so cert-review's root rule gives it INCOMPLETE ("unverifiable input").
- 0.99.0-3 comes from this recipe: `rustc-1.98.1-src.tar.xz` by sha256 (Cargo is its `src/tools/cargo`), with every crate from the tarball's `vendor/` (`--locked --offline`), wasi-sdk 34.0 by sha256, and no stage or prebuilt path. At this head, `repack-input.mjs --package wasi-cargo` gives `attested: true`.
- The five crates Cargo patches (git2 0.21.0, home 0.5.12, filetime 0.2.29, tar 0.4.46, jobserver 0.1.34) now come from `vendor/`, not a `curl` of static.crates.io without a hash.

**Same behaviour.**
- `cert/build.mjs` and `cert/users.mjs` pass on 0.99.0-2, with wasi-rustc 1.98.1-4, on slicc-kernel 1.102.6 under users enforce. They are the fixed corpus: a two-crate path workspace with a build.rs (`count=12 triangle=78 by=build.rs`), a fresh rebuild, a rerun-if-changed rebuild (`count=20 triangle=210`), a type error with rc 101, and users enforce cases. ladder-pr runs the same specs on 0.99.0-3. The PR body records both sides.
- **The import set** of 0.99.0-2's `bin/cargo.wasm` (24,626,898 bytes): 44 imports from `wasi_snapshot_preview1`, `env.memory`, `wasi.thread-spawn` and `wasix_32v1.{sock_open, sock_connect, proc_spawn3, proc_join}`. The PR body records 0.99.0-3's size and imports against this. Any new import must be one slicc-kernel implements on the cert pin (1.102.6) and on the kernel-compat floor.

## 0.99.0-4: cargo test, the allocator refresh and the initial heap (homescoop#1043, #1287, 2026-10-20)

- **cargo test:** with the cert's previous `wasi-rustc@1.98.1-4`, `cargo test` in a new project fails on slicc-kernel 1.134.3 with `rust-lld: error: …libstd-d774a4aed4fca25e.rlib(…): undefined symbol: pthread_join` (and `pthread_detach`). With 1.98.1-6, the published cargo 0.99.0-3 passes. The fix is in wasi-rustc 1.98.1-5+, which ships wasi-sdk 34's wasm32-wasip1 libc with its pthread stubs; cargo's part is the cert's rustc pin and the README.
- **Doc tests** (not a regression): `cargo test` on a library runs rustdoc after the unit tests, and fails with "could not execute process `rustdoc`" because rustdoc isn't packaged. The README says to pass `--lib`/`--tests` or set `doctest = false`.
- **#1287:** the published 0.99.0-3 gives 0 traps in the 4 builds and peaks at 52 MiB, so the row is a guard and the initial heap is sized from it.

## 0.99.0-5: no rustdoc (homescoop#1463, 2026-10-21)

The published 0.99.0-4 runs `cargo test` on a library with a doc test (wasi-rustc 1.98.1-6/-8): the unit test passes, then `could not execute process \`rustdoc …\` (never executed) … No such file or directory (os error 44)`, exit 101. `cargo test --doc` and `cargo doc` fail the same way, without saying that rustdoc isn't packaged. Packaging rustdoc (an optional wasi-rustdoc from the rustc tree) is filed as an unscheduled enhancement.


## 0.99.0-6: cargo rustdoc without rustdoc (homescoop#1540, 2026-10-21)

The published 0.99.0-5 covers `cargo doc`, `cargo test --doc` and `cargo test`, but `cargo rustdoc --offline` in a `cargo new --lib` crate still fails with `could not execute process \`rustdoc …\` (never executed)` … `No such file or directory (os error 44)`, rc 101, without saying that rustdoc isn't packaged (0.99.0-4 fails the same way, so it isn't a regression). The new cert/test.mjs row expects "cargo rustdoc needs rustdoc: rustdoc isn't available in slicc" and no os error 44, so 0.99.0-5 fails it. doc, rustdoc and test are the only cargo subcommands that run rustdoc (src/bin/cargo/commands at 797e8a9bc).

## Cert coverage: registry, proc macros, patches, the heap's grow path and rustdoc in a workspace (homescoop#1044, 2026-12-21)

This is a cert-only change, and the published 0.99.0-6 is certified as it is. The local runs used the cert harness that `scripts/cert-review/harness.sh` installed: npm resolved the deprecated pin 1.134.3 to slicc-kernel 1.205.13, with wasm-bash 5.3.0-25, wasm-coreutils 9.12.0-19 and wasi-rustc 1.98.1-6. `registry.mjs` also ran on 1.134.3. `cert/meta.json` now pins that harness: kernel 1.205.13 (the dev pin) and those three peers.

- **`cert/rustdoc.mjs`** (both older versions are in `meta.json`'s `negatives`, so the `cert` job runs them):
  - 0.99.0-6 passes 39 of 39.
  - The published 0.99.0-5 fails 9 of 39. `cargo rustdoc -p b`, with `--lib`, `--bin a` and `RUSTDOC=/nope/rustdoc`, runs rustdoc and gets `could not execute process \`rustdoc …\` (never executed)` … `No such file or directory (os error 44)`, rc 101. It also leaves `target/wasm32-wasip1/doc` behind.
  - 0.99.0-4 fails 18 of 39: those rows plus every skip row. `cargo test` runs the unit tests, then `Doc-tests b` fails with `error: doctest failed, to rerun pass \`-p b --doc\`` (os error 44), rc 101. `RUSTDOC=/nope/rustdoc cargo doc` fails the same way on `/nope/rustdoc`.
- **`cert/grow.mjs`:**
  - The new assertion fails when cargo never outgrows its 64 MiB initial heap. `test.mjs`'s 3-crate workspace stays within it (52 MiB at most), which is why this spec exists.
  - A first draft of the workspace, whose members didn't depend on each other, peaked at 69 MiB, but one of its rounds stayed at 64 MiB. The committed workspace chains its members and reached 70 MiB in each of 3 rounds on 1.205.13, with 0 traps.
  - On the old cert kernel 1.134.3 (with wasm-bash 5.3.0-19 and wasm-coreutils 9.12.0-8), the same workspace stayed at 64 MiB in all 3 rounds in CI (ladder-build run 50792370095): the builds and the output passed, but nothing grew. So the cert kernel moved to 1.205.13, and the spec runs 2 to 5 rounds, until one grows.
  - The older release without the refresh is 0.99.0-3, which has no `cargo-refresh-alloc.patch` and a smaller initial heap. It was not run: local browser runs stopped on 12-21 (PM), and CI certifies only the PR's tarball. homescoop#1287's trap is a V8 race (8% of runs on the canary), so a -3 run isn't expected to trap on demand. The 0-trap assertion is a guard, not a reproducer.
- **`cert/registry.mjs`:**
  - No older release lacks these rows: the issue's version of the spec passed on 0.99.0-2 and -3. The spec carries its own broken fixtures instead:
    - `badsum`, whose index cksum doesn't match its bytes, is refused with rc 101 and leaves nothing in the cache;
    - a zeroed `Cargo.lock` checksum fails with rc 101;
    - with the registry answering 503, `--offline` still builds from the cache;
    - with HOME=~/h2 and no CARGO_HOME, `cargo fetch` caches the crate under ~/h2/.cargo, so cargo's home follows $HOME. There's no unset-HOME row: what HOME the child gets then depends on the shell and the kernel. In CI, cargo still found a home, one without the tinyadd cache, and the review browser on 1.205.13 showed `/home/web_user`.
  - Builds without `home.patch` or `tar.patch` can't be certified. Without `home.patch`, the home crate has no `home_dir_inner` on WASI, so cargo doesn't compile. Without `tar.patch`, tar's `set_perms` returns "Not implemented" for each unpacked file (the patch's context).

## grow.mjs grows on the first round (homescoop#2716, 2026-12-21)

This is a cert-only change, and the published 0.99.0-6 is certified as it is.

- **The flake:** in #1044's CI cert (ladder-build run 50808022084, job 156844604742), on slicc-kernel 1.205.13, round 1 of the 30-member workspace stayed at exactly 64 MiB and round 2 reached 70 MiB. On slicc-kernel 1.205.13's Node entry, with the same peers, the old spec stayed at 64 MiB in all 5 of its rounds and failed.
- **The workload now:** m01's build.rs prints 40 MiB of log lines to stdout. Cargo reads a build script's whole stdout into one buffer before it parses the `cargo:` lines and saves it as `target/<triple>/debug/build/m01-<hash>/output`, so that buffer can't fit in the 64 MiB heap next to what cargo already holds. m01's build script runs first, because every other member depends on m01, so the other 29 members build in the grown memory. The spec checks that the saved output is all 41,943,072 bytes.
- **The new assertion** is per round: every round's VmSize must go above 64 MiB, not just one of 2 to 5. There are now always 2 rounds.
- **Node entry, 0.99.0-6:** 94 MiB in each of 6 rounds, 2 to 3 s into each build, with 0 traps, at 21 to 23 s a round (the old spec's rounds took 21 to 22 s).
- **NEGATIVE, the same spec with the log set to 0 lines** (so the old workload): round 1 reached 70 MiB at 16 s, round 2 stayed at 64 MiB, and the spec failed with `round 2: cargo's wasm memory grows past the 64 MiB initial heap`.

## 0.99.0-7: /name and name are different files (slicc-kernel#2704, 2026-12-23)

- **What was wrong:** wasi-libc and Rust's std drop the leading slash, so the published 0.99.0-6 reads the working directory's `x.toml` for `--config /x.toml`, and `cargo new /app` creates `app` in the working directory and exits 0.
- **The change:** cargo.wasm links a wasi-libc with homescoop's path lookup (`scripts/wasi-libc-paths.sh`), and the `cargo.wasm` command has `"preopenRoot": true`. No patch changes.
- **Negative:** 0.99.0-6 fails `cert/root-names.mjs` with 21 of 112 rows wrong (slicc-kernel 1.195.3, users enforced): 14 `--config /name`, 2 `cargo new /name`, 3 for `/Cargo.toml` and 2 builds into `/name`.
- **With which rustc:** 0.99.0-6 with wasi-rustc 1.98.1-10 builds `--target-dir /name` into the working directory; with 1.98.1-11 that build fails, because only rustc looks in `/`. This version builds into `/name` with either. A project in `/src` needs wasi-rustc 1.98.1-11.
- **The kernel floor:** `>=1.195.3`, the package's first. `bin/cargo` starts cargo.wasm by its path in `node_modules`, and kernels before 1.95.0 don't apply `"preopenRoot"` to that: there, 0.99.0-7 can't open `/root/.cargo/.package-cache` and no build starts.
- **New for users:** cargo finds a `/Cargo.toml`, as on Linux. Its workspace search looks there from every project without a `[workspace]` table, so one that a user may not read stops cargo in that user's projects.

## 0.101.0-1: Cargo 0.101 from Rust 1.100.1 (2026-12-24)

- **No new negative:** the published 0.99.0-7 passes every spec of this version except the two that name a version or a place: `build.mjs` (`cargo --version`) and `grow.mjs`. Cargo 1.100 keeps a build script's output in `build/<package>/<hash>/run/stdout`, 0.99 in `build/<package>-<hash>/output`.
- **Working directory:** cargo's std no longer takes it from `PWD` unchecked; wasi-rustc's old patch 0013 is gone here too. `root-names.mjs` and `users.mjs` pass without it, and 356 names each for manifests and config files read the same as with 0.99.0-7.

## 0.101.0-3: newer C libraries and crates (2026-12-24)

- **What changes:** libgit2 1.9.6 to 1.9.8, SQLite 3.53.2 to 3.55.0 with wasm-sqlite3's `fts5-cve-fixes.patch`, zlib 1.3.2 to 1.4, serde_json 1.0.150 to 1.0.157, url 2.5.8 to 2.5.9 with form_urlencoded 1.2.3. No change in cargo's own code.
- **Negative:** 0.101.0-1 fails `cert/libraries.mjs` at `cargo -vV`, which names libgit2 1.9.6. The other rows pass there: they show that normal use still works.
- **LICENSE:** it said that no C zlib is linked. libgit2 brings it in, in every version so far; the text and its notice are there now.

## 0.101.0-3: cargo reads git repositories, and cargo package works (homescoop#3227, 2026-12-24)

- **What was wrong, in every version so far:** gix maps the files of a git repository into memory, and memmap2 answers "unsupported" on WASI. So a build failed inside a repository if `build.rs` printed no `rerun-if-changed`, and `cargo package` failed there too. Outside a repository `cargo package` crashed as well: the tar crate has no file headers for wasm.
- **The change:** `patches/memmap2.patch` reads the file for the one kind of map gix uses, private and read-only; every other kind stays unsupported. gix has no switch for reading, except for packed-refs. `patches/tar.patch` fills the headers as on Windows: 0755 for folders, 0644 for files. `cargo fix` says why it can't work.
- **Executable files (homescoop#3235):** WASI says no file is executable, so a file that git has as 100755 looked changed, and `cargo package` stopped. cargo now sets `core.fileMode` to false for its check, in submodules too.
- **Memory:** a pack is read whole. `cargo package --list` in a repository with a 300 MB pack took 0.5 s on the Node kernel.
- **Negative:** 0.101.0-1 fails `cert/git.mjs` at the first build.

## 0.101.0-4: two more fixes in SQLite's FTS5 (2026-12-29)

- **What changes:** SQLite gets upstream's fixes for CVE-2026-161338 and CVE-2026-161339 (`packages/sqlite3/fts5-flush-fixes.patch`). cargo has no FTS5 table.
- **Negative:** 0.101.0-3 fails `cert/libraries.mjs` at its last row, where THIRD-PARTY-NOTICES.md has to name both fixes. Normal use of cargo is the same with both versions.

## 0.102.0-1: Cargo 0.102 from Rust 1.101.0, and git dependencies (2026-12-30)

- **Git dependencies work.** Rust 1.101.0's Cargo fetches them with the `git` command if it is installed. `patches/cargo.patch` starts git through the WASIX bridge and drops the old refusal; it refuses only without git, or with `net.git-fetch-with-cli = false`, because libgit2 has no network transport on WASI. After a failed `git fetch` it leaves out upstream's hint to try that setting.
- **Negative:** 0.101.0-4 fails `cert/git-deps.mjs` at the first build: "git dependencies are not supported in the SLICC realm".
- **By hand:** `itoa` from github.com, its HEAD and a tag by `rev`, on the Node kernel with a real network.
- **Newer libraries:** Rust 1.101.0's lock file still has the older libgit2, zlib, serde_json and url, so the pins stay.
- **Cargo's threads sleep through the kernel.** In Safari and the Mac app, long builds with many threads could use up the page's memory: a worker that sleeps in `memory.atomic.wait32` keeps WebKit from finishing a garbage collection. slicc-kernel 1.230.3 and newer handle that for sleeps through `wasix_32v1.futex_wait` (slicc-kernel#3146). `scripts/wasi-futex-wait.c` is the hook for that in wasi-libc, and wasi-rustc's patch 0020 sends std's own sleeps to wasi-libc.
- **Older kernels** have the import too, and nothing changes there: the floor stays at 1.195.3. If the kernel refuses a sleep, the hook tries up to ten times and then uses the old instruction. A kernel can refuse in the moment after another thread has grown the memory.
- **Measured in WebKit,** with a small script in place of rustc: 15 builds of 40 crates per page were right in 6 of 6 pages with this change, and in 0 of 6 without it.
- **Its negative:** 0.101.0-4 fails `cert/sleep.mjs` at the missing import. Its builds in that spec would pass on Node and Chrome.

## 0.102.0-2: build scripts can start programs (homescoop#3427, 2026-12-30)

- **What was wrong:** libc, num-traits, rustversion and many other crates run rustc in their build script, and Rust's std can't start programs on WASI. A failed build script showed only its exit status: `patches/cargo.patch` had dropped what it printed.
- **The change:** cargo links wasi-rustc's `slicc-process.o` into build scripts and proc macros. With a wasi-rustc before 1.101.0-2, which has no such file, everything is as before.
- **Not for `cargo run` and `cargo test`:** `cargo build` and `cargo run` use the same program, so it would import functions that only slicc has.
- **C code:** the `cc` crate starts plain `clang` for WASI, and wasm-clang's finds no headers that way. Its `cc` and `c++` do. cargo names them to build scripts, last of all, and only if nobody has named a compiler.
- **How far it goes:** of 60 much-used crates whose build script or macro can start a program, 57 build with a trial version of this, and 29 with 0.102.0-1. ring and zstd-sys need wasm-clang. lz4-sys compiles with it but doesn't link: its own allocation functions are left out on WASI.
- **The kernel floor** is now 1.195.29, which wasm-clang needs. It was 1.195.3.
- **The cert kernel** goes from 1.205.13 to 1.230.7. `cert/sleep.mjs` failed once on 1.205.13, in the third of its three builds: "failed to write …/invoked.timestamp: Bad address (os error 21)". Before slicc-kernel 1.230.7 a file access can fail like that when another thread has just grown the memory (slicc-kernel#3166). It is rare: 30 more builds of the same crates passed on 1.205.13, 30 on 1.230.7 and 30 on 1.232.2.
- **Negative:** 0.102.0-1 fails `cert/build-scripts.mjs` and `cert/c-crates.mjs` at the first build.

## 0.102.0-3: cargo.wasm is built with wasi-sdk 35 (homescoop#3283, 2027-01-01)

A toolchain change only: the same source, crates and patches. There is no negative, because nothing changes for users. It is released together with wasi-rustc 1.101.0-3 and works with 1.101.0-2 too, which its cert installs.
