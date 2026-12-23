# Negative proof (wasi-biome)

**Date:** 2026-10-09 (2.5.15-1; 2.5.15-2 the same day)

## Patch removed (0001-wasi-cli.patch)

biome_cli does not build for wasm32-wasip1(-threads) without it. With
`cargo check -p biome_cli` (toolchain 1.98.1):

- without `--cfg tokio_unstable`: `error: Only features
  sync,macros,io-util,rt,time are supported on wasm.` (tokio);
- with it, reqwest (pulled in by `biome upgrade`) fails:
  `no method named abort_with_reason found for struct AbortController`,
  `no method named set_cache found for struct RequestInit`;
- biome_cli itself has no daemon transport for a target that is neither
  unix nor windows (service/mod.rs), which service/wasi.rs provides.

## biome_fs temp_dir hunk

The first CI build (run 37937547107, tarball af4e9bbc…, without that hunk)
on slicc-kernel 1.23.0's Node entry: every command, `biome --version`
included, aborts with exit 134:

```text
Source Location: /rustc/48a229ce…/library/std/src/sys/paths/wasi.rs:44:5
Message: not supported by WASI yet
biome: wasm trap: unreachable
```

## PWD hunk

std::env::current_dir() is `/` for a wasi-libc program on slicc-kernel
1.23.0 (checked with a probe: `current_dir=Ok("/")`, `PWD=Ok("/home/app")`).
The working directory the patch takes from PWD is what the unpatched
build would see when PWD is `/`. `cert/checklist.mjs` with `PWD=/` on every
biome run fails at the first project case:

```text
biome check . → 1
× Failed to resolve the configuration from @ai-ecoverse/slicc-shared-web/biome
  Caused by: Could not resolve @ai-ecoverse/slicc-shared-web/biome: module not found
```

## run_server and --watch hunks (2.5.15-2)

Published 2.5.15-1 (CI artifact 111ce5e3…, run 37942614733) does not have
them; Ctrl-C recovers the hang. That build on
slicc-kernel 1.23.0's Node entry: `biome __run_server` printed nothing and
was still running when the 180 s guard stopped it (it starts the file
watcher on a blocking thread, and dropping the tokio runtime waits for it),
and `biome check --watch .` printed nothing in 60 s, not even the first
run. The cert's refusal cases fail on a hang after 60 s.

## Empty wasm

`bin/biome.wasm` replaced with an empty file (what `prove-negative.mjs`
does), `cert/checklist.mjs` on slicc-kernel 1.23.0's Node entry → FAIL
(`CompileError: WebAssembly.compile(): BufferSource argument is empty`).

## Wrong-output cases (in-spec)

The checklist asserts exit statuses, file counts, the rules and files
reported, exact formatter output (files and stdin) and the refusal
messages.

## THIRD-PARTY-NOTICES.md names the wrong wasi-sdk (2.5.15-3, homescoop#472)

`cert/notices.mjs` against the published `@ai-ecoverse/wasi-biome@2.5.15-3` on
slicc-kernel 1.23.0:

```text
browser-cert: FAIL packages/wasi-biome/cert/notices.mjs
AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal:
+   "## wasi-libc (wasi-sdk-31; Rust's self-contained wasm32-wasip1-threads libc)"
-   "## wasi-libc (wasi-sdk-33; Rust's self-contained wasm32-wasip1-threads libc)"
```

Rust 1.98.1 builds its self-contained wasm32-wasip1-threads libc with
`WASI_SDK_PATH=/tmp/wasi-sdk-33.0-x86_64-linux`. The four licence files are
the same at both tags, so only the heading and the URLs were wrong.
`scripts/check-rust-wasi-sdk.mjs` now checks the table against that
Dockerfile on every build.

## 2.5.15-5: the allocator refresh and the initial heap (homescoop#1287, 2026-10-20)

There's no published negative for the trap: the 2.5.15-4 stress probe (3 × biome check of 400 files and 1 × 3000 files, kernel 1.132.1) didn't trap, and the trap is a V8 race (slicc-kernel#1172) that azw9's canary and wasi-pnpm's loop showed at 5–12% of rounds under heavier allocation. The row fixes 0 traps in 8 rounds and the memory staying within the recorded initial heap. Probes: 400 files peak at 21 MB (VmSize), 3000 files at 98,496 kB, hence 128 MiB.

## 2.5.15-6: homescoop.patches (homescoop#1347, 2026-10-20)

The published 2.5.15-5's `package.json` lists `homescoop.patches: ["0001-wasi-cli.patch"]`, while its build applied 0001 and 0002. `scripts/check-package-meta.mjs` now compares the list with the recipe's patches, and fails 2.5.15-5's package.json. The binary doesn't change.


## 2.6.3-1: Biome 2.6.3 (Renovate #1934, 2026-11-01)

- **What failed on f1595eff (run 41309172648):** `0001-wasi-cli.patch` did not apply, `Hunk #1 FAILED at 65` in `crates/biome_cli/Cargo.toml`. Biome 2.6 has no `reqwest` in `biome_cli`, takes `self_update` 1.2 (features `github`, `rustls`, `ureq`), and calls `ureq` itself in `commands/upgrade.rs`.
- **The rebase:** the Cargo.toml hunks move `self_update` and `ureq` to the `cfg(not(target_os = "wasi"))` dependencies. `ureq` alone would still compile for wasm (`cargo check`, Rust 1.98.1), so the move is about the graph: the check's fingerprints for `wasm32-wasip1-threads` have no `ureq`, `self_update`, `rustls` or `ring`, and `upgrade_wasi.rs` needs none of them. The other hunks apply unchanged, with offsets. `0002` applies unchanged.
- **No version in the spec:** `checklist.mjs` reads the version from recipe.yaml (`recipeVersion`, `reportsVersion`), so a Renovate bump needs no cert edit (as sqlite3 in homescoop#1791, wasi-uv in homescoop#1920).
- **Negative:** the published 2.5.15-6 fails the new checklist at its first version check, `biome --version names 2.6.3, recipe.yaml's version: Version: 2.5.15` (`browser-cert --spec checklist.mjs`, slicc-kernel 1.134.3).
- **Notices on f55a6eb9 (run 41313728749):** the build stopped in `rust-crate-notices.mjs`, `no licence file in boa_ast 0.22.0 …`. Biome 2.6 links eight boa-dev/boa crates that ship no licence file. `scripts/crate-licences.json` pins the repository's `LICENSE-MIT` for `boa_ast`, `boa_engine`, `boa_gc`, `boa_interner`, `boa_parser`, `boa_string` 0.22.0 (at 337a3668) and `small_btree`, `tag_ptr` 0.1.0 (at ad8739f5), the commits in their `.cargo_vcs_info.json`. They are Unlicense OR MIT, so one text is enough. The `react_compiler` crates also ship none, but they are a git dependency: the repository's LICENSE is found as before.
- **The next crate in line:** `float16` 0.1.7 keeps its texts in a `LICENSES` directory, which matched the licence pattern and failed with `EISDIR` on the same script. `licenceFiles` (`scripts/rust-crate-notices-lib.mjs`) now reads the files inside such a directory. `scripts/test/rust-crate-notices.test.mjs` covers it. Every other crate's output is the same, and `list-touched-packages` names only wasi-biome. On the patched 2.6.3 tree, `rust-crate-notices.mjs` and `check-rust-notices.mjs` pass with 261 crates.
- **Negative:** the published 2.5.15-6 fails `cert/notices.mjs` at the new boa_ast row, as it does not link Boa (`browser-cert --spec notices.mjs`, slicc-kernel 1.134.3).
- **The summary moved to stderr (run 41318176605):** upstream's biomejs/biome#12593, in 2.6.3, prints the default reporter's summary to stderr. `checklist.mjs` read it from stdout and stopped at the clean `biome check .`. The check, ci, format and lint rows now read stderr, and the clean check also expects an empty stdout. Stdin formatting and `stop` stay on stdout. CI's 2.6.3-1 build of 6b145003 passes the whole checklist. The published 2.5.15-6 fails at the version check first; with recipe.yaml's version set to 2.5.15 in a copy of cert/, it fails at `the summary goes to stderr since 2.6.3`, since it prints `Checked 4 files` on stdout (slicc-kernel 1.134.3).

## 2.6.4-2: the working directory, not a stale PWD (2026-11-09)

- **The defect:** 0001 took `PWD` as it was. A parent that sets a child's working directory without rewriting `PWD` (Node's `spawnSync('biome', …, { cwd })`, on real Node too; `@ai-ecoverse/biome-jsh` lints that way) made Biome look for the file in the parent's directory: `/tmp/zz.ts internalError/io … No such file or directory (os error 44)`, then `No files were processed in the specified paths`.
- **What the kernel gives a wasi-libc program** (a Rust `wasm32-wasip1-threads` probe built with 1.98.1, on slicc-kernel 1.134.3 and 1.176.2 alike): `current_dir()` is `/` in every case, `stat(".")` has the real working directory's device and inode, `..` reaches its parent, `/proc/self/cwd` is `ENOENT`, and a spawn without `PWD` gets the kernel's `PWD=<cwd>`. Before any chdir, `stat("/")` is `.`'s (`/` is no preopen, so it reaches the cwd), so `PWD=/` would pass a device and inode check. Dropping the chdir is the old negative above (`extends` does not resolve with `PWD=/`), so 0001 now takes `PWD` only when it is absolute, not `/`, has no `..` and is `.`'s device and inode, and otherwise walks `..` up to the root as getcwd(3) does.
- **Negative:** the published 2.6.4-1 fails `cert/cwd.mjs` at its first case, node's `spawnSync` with `{ cwd }` and `PWD=/tmp` inherited (`browser-cert --spec cwd.mjs`, slicc-kernel 1.176.2). Run to the end, 19 of its 51 assertions fail: `PWD=/tmp` (not found), `/nonexistent`, `sub` and `/` (exit 0 with Biome's defaults: no noFloatingPromises, so the project's configuration was not found), the cwd spelt with `..` (exit 134), and cwd `/` with `PWD` naming the project (that project's file linted). PWD removed and `sh -c` pass on 2.6.4-1 too, since the kernel and the shell reset `PWD`. 2.6.4-2 passes all 51, and the whole cert (checklist, cwd, notices, stress) on slicc-kernel 1.176.2.
- **The cert kernel moves to 1.176.2:** slicc-jsh 0.64.0, whose `node` the case needs, asks for slicc-kernel >=1.172.2.

## 2.6.5-1: grit-pattern-matcher / grit-util 0.5.2 (Renovate #2036, 2026-11-11)

- **What failed on c1f4e983 (run 43039218150):** the notices step in host-build and rebuild threw `no licence file in grit-pattern-matcher 0.5.2 (…), and no scripts/licence-texts/MIT.txt`. Biome 2.6.5 bumps `grit-pattern-matcher` and `grit-util` from 0.5.1 to 0.5.2; both crates still ship no licence file in their crates.io package (same as 0.5.1). The other Cargo.lock changes vs 2.6.4 (`libmimalloc-sys`, `libz-sys`) ship licence files.
- **The pin:** `scripts/crate-licences.json` adds `grit-pattern-matcher 0.5.2` and `grit-util 0.5.2` to getgrit/gritql's `LICENSE` at `b3e9e54f` (the commit in each crate's `.cargo_vcs_info.json`). That text adds `Copyright (c) 2025-present Biome Developers and Contributors.` on top of Iuvo AI; sha256 `dbc45000…`. The 0.5.1 pins stay (commit `0de0cdbe`, Iuvo-only copyright).
- **Negative:** the published 2.6.4-2 fails `cert/notices.mjs` at the new grit-pattern-matcher row (`Copyright (c) 2025-present Biome Developers`), because it still links 0.5.1 whose pinned text has only Iuvo AI (`browser-cert --spec notices.mjs`).
- **Patches / cert version / README:** `0001` and `0002` still apply on 2.6.5; `checklist.mjs` already reads the version from `recipe.yaml`; the README's older packaging lines are packaging revisions or already carry a historical cue the check accepts.

## 2.6.7-1: Rust 1.99.1, read from recipe.yaml (Renovate #2170, 2026-11-19)

- **What failed on 8cde3507 (run 44442655286, job `cert (wasi-biome)`):** `cert/notices.mjs` asserted `## Rust 1.98.1 standard library (MIT OR Apache-2.0)`. Biome 2.6.7's `rust-toolchain.toml` moves the channel from 1.98.1 to 1.99.1, so the build (which names the rustc it ran) shipped a Rust 1.99.1 section. The rest of the cert (checklist, cwd, stress) passed.
- **No version in the spec:** `recipe.yaml` now pins `toolchain.rust` (as wasi-tsrs, wasi-bat and wasi-eza do). `build.sh` fails when it is not the source's `rust-toolchain.toml` channel, and again when the rustc that built `biome.wasm` is another version, so a Renovate bump that moves Biome's toolchain stops with that message and a one-line recipe edit. `cert/notices.mjs` reads `toolchain.rust` from `recipe.yaml` and the wasi-sdk from that Rust's row in `scripts/build-common.sh`'s `homescoop_notice_rust` table (checked against Rust's dist-various-2 Dockerfile on every build), instead of `1.98.1` and `wasi-sdk-33` in the spec. The std check is stricter than before: exactly one Rust standard library section, and it carries Rust's COPYRIGHT, LICENSE-MIT and LICENSE-APACHE texts.
- **Negative:** the published 2.6.6-1's `THIRD-PARTY-NOTICES.md`, through `checkNotices` (the spec's whole body) in node, fails at its first row: `one Rust standard library section, for recipe.yaml's toolchain.rust 1.99.1`, actual `## Rust 1.98.1 standard library (MIT OR Apache-2.0)`. With `1.98.1` passed in, the same file passes every row, so only the version differs; the licence texts of 1.98.1 and 1.99.1 have the same sha256 in the table.
- **The other cert files:** `checklist.mjs` already reads the Biome version from `recipe.yaml`; `cwd.mjs` and `stress.mjs` name no toolchain. `0001` and `0002` apply on 2.6.7 (CI's build of 8cde3507).

## 2.6.8-1: Rust 1.100.0, whose wasi-libc is wasi-sdk-34 (Renovate #2210, 2026-11-22)

- **What failed on 6c855014 (run 45067791264, job `host-build (wasi-biome)`):** build.sh's guard, `wasi-biome: recipe.yaml's toolchain.rust 1.99.1 is not biome 2.6.8's rust-toolchain.toml channel`. Biome 2.6.8's `rust-toolchain.toml` moves the channel from 1.99.1 to 1.100.0 (upstream's "update to rust 1.100" change). `rebuild`, `npm-parity`, `cert`, `reproducible` and `review` failed after it, for want of the build's artifact.
- **The toolchain:** `recipe.yaml`'s `toolchain.rust` is 1.100.0. Rust 1.100.0's dist-various-2 Dockerfile builds the wasm32-wasip1-threads wasi-libc from wasi-sdk-34 (its release notes: "WASI SDK version was bumped from 33 to 34"), so `homescoop_notice_rust` in `scripts/build-common.sh` gets a 1.100.0 row with `wasisdk=wasi-sdk-34`. Rust's COPYRIGHT, LICENSE-MIT and LICENSE-APACHE at 1.100.0 have the same sha256 as at 1.99.1. wasi-libc's LICENSE, LICENSE-MIT and cloudlibc LICENSE at wasi-sdk-34 are those of wasi-sdk-33, but `libc-top-half/musl/COPYRIGHT` is not (one contributor's name changed; sha256 `b870108e…` against `f9bc4423…`), so its sha256 moves from one literal into each row (`musl=`). The other rows keep `f9bc4423…`. Biome takes Rust from rustup through `rust-toolchain.toml`, with no patched standard library, so nothing else follows the Rust version.
- **Committed test:** `scripts/test/rust-wasm-build.test.mjs` requires a `musl=` in every row of the table (the same one for rows that name the same wasi-sdk) and the musl COPYRIGHT fetched with it, and a row for each `toolchain.rust` a recipe's `build.sh` hands to `homescoop_notice_rust`. With main's `scripts/build-common.sh` it fails twice: `Rust 1.98.1 has no musl= (its wasi-sdk's musl COPYRIGHT sha256) in homescoop_notice_rust's table` and `packages/wasi-biome: recipe.yaml's toolchain.rust 1.100.0 has no row in homescoop_notice_rust's table`.
- **Negative:** the published 2.6.7-1's `THIRD-PARTY-NOTICES.md`, through `checkNotices` (the spec's whole body) in node, fails at its first row: `one Rust standard library section, for recipe.yaml's toolchain.rust 1.100.0`, actual `## Rust 1.99.1 standard library (MIT OR Apache-2.0)`. With that heading renamed to 1.100.0 it fails at the next: `one wasi-libc section, wasi-sdk-34, what Rust 1.100.0 builds wasm32-wasip1-threads from`, actual `## wasi-libc (wasi-sdk-33; Rust's self-contained wasm32-wasip1-threads libc)`. With `1.99.1` and `wasi-sdk-33` passed in, the same file passes every row, so only the toolchain differs.
- **Biome 2.6.7 to 2.6.8 on WASI:** `Cargo.lock` adds no crate and no version (three new edges, between workspace crates and to `either`, which 2.6.7-1 already links), so `scripts/crate-licences.json` needs no pin. The files `0001` and `0002` patch (biome_cli's `Cargo.toml`, `main.rs`, `commands/daemon.rs`, `commands/mod.rs`, `runner/mod.rs` and `service/mod.rs`, biome_fs's `utils.rs`) are byte for byte those of 2.6.7, so both apply as they are, and 0001's `wasi_working_directory` (PWD only when it is `.`, else the walk up `..`) stays; `cert/cwd.mjs` checks it on the 2.6.8 build. `.cargo/config.toml` adds `[registry] global-min-publish-age`, a resolver setting that `cargo build --locked` does not use.
- **The other cert files:** `checklist.mjs` reads the Biome version from `recipe.yaml`; `notices.mjs` reads `toolchain.rust` and that Rust's wasi-sdk row, so it needs no edit; `cwd.mjs` and `stress.mjs` name no toolchain. `meta.json`'s notices row adds wasi-sdk-34 for 1.100.0. The package README names no Rust version.

## 2.6.8-2: npm's @biomejs/biome launcher through BIOME_BINARY (2026-12-01)

- **Cert and README only:** the binary is 2.6.8-1's, unchanged. `cert/npm-launcher.mjs` certifies what 2.6.8-1 already does, so the published 2.6.8-1 passes it; there's no build-level negative, and the revision exists to publish the README.
- **The failure it documents, measured in seven** (slicc-kernel 1.195.x, node 22 emulation, `process.platform` linux, `arch` x64): `node bin/biome --version` of the npm package @biomejs/biome 2.6.8, without `BIOME_BINARY`, exits 1 with `Error: Cannot find module '@biomejs/cli-linux-x64/biome'`. With `BIOME_BINARY=/usr/bin/biome`, `--version` prints `Version: 2.6.8`; `ci` exits 1 on an unformatted file and 0 on a formatted one. The spec's first case is that failure (it fails if the launcher ever finds a native package); its other cases fail on an empty biome.wasm (what `prove-negative.mjs` does), as the whole cert does.
- **Not run here:** the spec under `scripts/browser-cert/run.mjs` (needs Chromium); see the PR.

## 2.6.9-1: 0001 rebased on Biome 2.6.9's workspace dependencies, no tracing-appender on WASI (Renovate #2293, 2026-12-01)

- **What failed on 0486bfe8 (run 46686192688, job `host-build (wasi-biome)`):** `0001-wasi-cli.patch` did not apply, `Hunk #1 FAILED at 70` and `Hunk #2 FAILED at 89` in `crates/biome_cli/Cargo.toml`. Biome 2.6.9's `biome_cli` takes its crates.io dependencies from the workspace: `self_update = { workspace = true, features = ["github", "rustls", "ureq"] }` (the root `Cargo.toml` has `self_update` 1.3.3 with `default-features = false`), `libc = { workspace = true }` (0.2.191), and `quick-junit`, `tracing-appender`, `tracing-tree` and `serial_test` the same way. Hunk #3 applied with fuzz 2 and would have added 2.6.8's own specs back, `self_update = { version = "1.2.0", default-features = false, … }` and `libc = "0.2.184"`. `rebuild`, `npm-parity`, `cert`, `reproducible` and `review` failed after it, for want of the build's artifact.
- **The rebase:** hunks 1 and 2 drop 2.6.9's `self_update` and `ureq` lines (and `tracing-appender`, below); hunk 3 puts the same lines, `workspace = true` with the same features, under `cfg(not(target_os = "wasi"))`, and `libc = { workspace = true }` under `cfg(target_os = "wasi")`, as upstream's `cfg(unix)` table has it. Other targets keep upstream's specs, and `Cargo.lock` is unchanged (`--locked`). For `wasm32-wasip1-threads`, `cargo tree -p biome_cli` on the patched tree has no `self_update`, `ureq`, `rustls` or `ring`, and links `libc` 0.2.191; for `x86_64-unknown-linux-gnu` it has `self_update` 1.3.3 and `ureq` 3.5.2, as without the patch.
- **What failed on 6fdc50ce (run 46699887918, job `host-build (wasi-biome)`), with that rebase:** `error[E0425]: cannot find function remove_symlink_file in crate symlink`, the same for `symlink_file`, then `could not compile tracing-appender`. Biome 2.6.9 moves `tracing-appender` from 0.2.4 to 0.2.5, which links the `symlink` crate for its latest-log link. `symlink` 0.1.0 has code for unix, windows and redox only, and exports none of its functions on WASI. `biome_cli` uses `tracing-appender` in one place: `setup_daemon_subscriber` in `commands/daemon.rs`, the rolling log file of `__run_server`, which 0001 already refuses on WASI before that call.
- **No tracing-appender on WASI:** 0001 moves `tracing-appender = { workspace = true }` to the `cfg(not(target_os = "wasi"))` table with `self_update` and `ureq`, and `commands/daemon.rs` gets three `#[cfg(not(target_os = "wasi"))]`: on the `Rotation` import, on the `setup_daemon_subscriber` call after the WASI early return, and on the function. Other targets compile the same code. The WASI build then warns about the imports only that function uses (`LoggingFilter`, `LoggingLevel`, `Layer`, `prelude`, `registry`, `HierarchicalLayer`), next to the unreachable statement and unused variables the early return already gave. `cargo check --release --locked -p biome_cli --target wasm32-wasip1-threads` (Rust 1.100.0, `--cfg tokio_unstable`, `HOMESCOOP_WASM_ALLOC_RS` set) passes on the patched tree. Its `cargo tree` loses `symlink` and `tracing-appender` and nothing else; `x86_64-unknown-linux-gnu` keeps `tracing-appender` 0.2.5.
- **The whole series, without offsets:** every hunk of `0001` and `0002` now applies at its own line, with no offset and no fuzz. Before, `commands/mod.rs` (+11), `main.rs` (+1), `runner/mod.rs` (-2), `service/mod.rs` (-1) and `0002`'s `main.rs` hunk (+2) applied with offsets. The hunks still mean the same thing: the `run_server` refusal at the top of `run_server`, the `upgrade_wasi.rs` module swap, the chdir at the top of `main`, `wasi_working_directory` at the end of `main.rs`, the `--watch` refusal before `session.watcher_factory.take()`, the WASI daemon module, and the allocator include after the last `#[global_allocator]` and before `fn main`. `main.rs`, `commands/daemon.rs`, `commands/mod.rs` and `service/mod.rs` are byte for byte 2.6.8's. `runner/mod.rs` and biome_fs's `utils.rs` changed outside the hunks; `ensure_cache_dir`, which takes 0001's `temp_dir`, is unchanged.
- **Biome 2.6.8 to 2.6.9 on WASI:** `rust-toolchain.toml` is still 1.100.0, so `toolchain.rust` and `homescoop_notice_rust` stay. The wasm links 266 crates (264 in 2.6.8; the same method reproduces the published 2.6.8-2's notice headings). The new names are `fearless_simd` 1.2.0 and `libm` 0.2.16, `tracing-appender` leaves, and 48 sections move version (`jiff` 1.0.1, `path-absolutize`/`path-dedot` 4.0.1, `parking_lot` 0.13.0, `similar` 3.2.1, `tokio` 1.54.1, …). All ship licence files: `rust-crate-notices.mjs` and `check-rust-notices.mjs` pass on the patched tree, and `scripts/crate-licences.json` needs no pin. `path-absolutize` 4 drops the `use_unix_paths_on_wasm` feature and takes unix paths on `target_family = "wasm"` itself. No new process spawning: biome_fs's `std::process::Command` (git, for `--changed`/`--staged`) is 2.6.8's.
- **The working directory matters in more places:** the traversal no longer absolutizes against `std::env::current_dir()` (path-absolutize). It joins relative inputs to `OsFileSystem`'s working directory, and the runner builds stdin, project and `extends` paths with `fs.biome_path` the same way. `main` takes that directory from `current_dir()` in `OsFileSystem::default()`, after 0001's chdir, so `wasi_working_directory` (PWD only when it is `.`, else the walk up `..`) stays and `cert/cwd.mjs` checks it on the 2.6.9 build. A root operand is now read with `symlink_metadata` and canonicalized for alias deduplication: Rust 1.100.0's `std::fs::canonicalize` is wasi-libc's `realpath` on `wasm32-wasip1-threads`, and on any error Biome keeps the logical path.
- **The npm launcher:** `bin/biome` of `@biomejs/biome` 2.6.9 (tarball sha256 `09fd9491…`) is byte for byte 2.6.8's, sha256 `604b5fb4…`, the same as `fixtures/biomejs-biome-2.6.8-bin.js`. The fixture, `cert/npm-launcher.mjs` and its `BIOME_BINARY` rows stay as they are, and the README's "2.6.9's, verbatim", from Renovate's refresh, holds.
- **Negative:** the published 2.6.8-2 (tarball sha256 `b1e100b8…`): its `bin/biome.wasm --version` (wasmer, threads) prints `Version: 2.6.8`. Through `checklist.mjs`'s `reportsVersion` in node, that output fails with `biome --version names 2.6.9, recipe.yaml's version: Version: 2.6.8`. With `2.6.8` passed in, it passes, so only the version differs.
- **Not run here:** the cert specs under `scripts/browser-cert/run.mjs` (they need Chromium); CI's cert job runs them on the build.

## 2.6.10-1: Rust 1.100.1 (Renovate #2508, homescoop#2509, 2026-12-15)

- **What failed on 0909db35 (run 49490910971, job `host-build (wasi-biome)`):** build.sh's guard, `wasi-biome: recipe.yaml's toolchain.rust 1.100.0 is not biome 2.6.10's rust-toolchain.toml channel`. Biome 2.6.10's `rust-toolchain.toml` moves the channel from 1.100.0 to 1.100.1. `rebuild` stopped at the same guard; `npm-parity`, `cert` and `reproducible` failed for want of the build's artifact.
- **The toolchain:** `recipe.yaml`'s `toolchain.rust` is 1.100.1, and `homescoop_notice_rust` in `scripts/build-common.sh` gets a 1.100.1 row. Fetched at the 1.100.1 tag, Rust's COPYRIGHT, LICENSE-MIT and LICENSE-APACHE have 1.100.0's sha256 (`172020db…`, `b71bd43a…`, `62c7a1e3…`). Its dist-various-2 Dockerfile is byte for byte 1.100.0's, with `WASI_SDK_PATH=/tmp/wasi-sdk-34.0-x86_64-linux`, and `check-rust-wasi-sdk.mjs 1.100.1 wasi-sdk-34` passes, so the row names wasi-sdk-34 and its musl COPYRIGHT `b870108e…`. wasi-libc's LICENSE, LICENSE-MIT, musl COPYRIGHT and cloudlibc LICENSE at wasi-sdk-34, fetched again, match the table.
- **Committed test:** `scripts/test/rust-wasm-build.test.mjs`'s "a row for every recipe toolchain.rust" test fails with main's `scripts/build-common.sh` and this `recipe.yaml`: `packages/wasi-biome: recipe.yaml's toolchain.rust 1.100.1 has no row in homescoop_notice_rust's table`.
- **The patch series, without offsets:** biome_cli's `Cargo.toml` moves its `[features]` table from the end to the top, four lines, so 0001's three `Cargo.toml` hunks applied at offset 4. Their headers now start four lines lower; the hunks are unchanged. Every hunk of `0001` and `0002` applies at its own line, with no offset and no fuzz (`patch -F0`). The other files they patch (`main.rs`, `commands/daemon.rs`, `commands/mod.rs`, `runner/mod.rs`, `service/mod.rs`, biome_fs's `utils.rs`) are byte for byte 2.6.9's.
- **Biome 2.6.9 to 2.6.10 on WASI:** `Cargo.lock` has the same 688 packages at the same versions. One edge goes: an xtask crate no longer depends on `biome_cli`. Every crate's `Cargo.toml`, parsed, has 2.6.9's dependencies and features (the tables are only reordered); the root drops five path entries for test and xtask crates. There's no new dependency to gate on WASI and no `scripts/crate-licences.json` pin. Non-test code adds no process, socket, thread or clock API. biome_fs's traversal now keeps one logical path for each physical file: a path spelt like its physical path is delivered as the walk finds it, and paths through a symbolic link wait for the end of the walk, when a second rayon scope delivers each file that no direct path reached. `std::fs::canonicalize` (wasi-libc's `realpath` on `wasm32-wasip1-threads`) still runs for the root operand and for link targets, now only once Biome accepts the link.
- **New cert row, `cert/linked.mjs`:** nursery `noArrayReduce` (new in 2.6.10) on in `biome.json`, `ln -s src linked`. `biome lint .` reports `src/count.js:2:9 lint/nursery/noArrayReduce` once, nothing as `linked/count.js`, `Checked 3 files`, `Found 1 error`. `biome lint linked` reports `linked/count.js` (the path it was reached by, delivered after the walk), `Checked 1 file`. Native `@biomejs/cli-darwin-arm64` 2.6.10 passes it, through a node stand-in for `ctx.run`.
- **Negative:** the published 2.6.9-1 (tarball sha256 `289ac79b…`) fails the new rows.
  - `checkNotices` (notices.mjs's whole body) in node, on its `THIRD-PARTY-NOTICES.md`, fails at its first row: `one Rust standard library section, for recipe.yaml's toolchain.rust 1.100.1`, actual `## Rust 1.100.0 standard library (MIT OR Apache-2.0)`. With `1.100.0` passed in, the same file passes every row, so only the toolchain differs.
  - Its `bin/biome.wasm --version` under wasmer 7.4.2 (threads) prints `Version: 2.6.9`, which fails `checklist.mjs`'s `reportsVersion`: `biome --version names 2.6.10, recipe.yaml's version: Version: 2.6.9`.
  - `cert/linked.mjs`, with its `bin/biome.wasm` under wasmer 7.4.2 (threads, the project as a volume), fails at its first lint row: `nursery/noArrayReduce is a rule of this Biome (new in 2.6.10)`, because 2.6.9 reports `Found an unknown key noArrayReduce` in `biome.json`. Native 2.6.9 fails at the same row.
- **The npm launcher:** `bin/biome` of `@biomejs/biome` 2.6.10 is byte for byte 2.6.8's, sha256 `604b5fb4…`, the same as `fixtures/biomejs-biome-2.6.8-bin.js`, so `cert/npm-launcher.mjs` stays as it is.
- **Not run here:** the cert specs under `scripts/browser-cert/run.mjs` (they need Chromium). CI's cert job runs them on the build.

## users: enforce, cert/users.mjs and cert/formatter-includes.mjs (homescoop#819, homescoop#2647, 2026-12-21)

The cert now boots its kernel with `"users": "enforce"`. The published 2.6.11-1 (tarball sha256 `45e9134a…`) passes the whole cert that way on the cert kernel, slicc-kernel 1.176.2 (`scripts/browser-cert/run.mjs`, headless Chromium): `checklist.mjs`, `cwd.mjs`, `formatter-includes.mjs`, `linked.mjs`, `notices.mjs`, `npm-launcher.mjs`, `stress.mjs` (0 traps, peak 128 MiB) and `users.mjs`. `users.mjs` and `formatter-includes.mjs` pass on the dev pin, 1.205.9, too. These rows add coverage, so the published version passes them. How each one fails:

- **`users.mjs` with `--users off`:** the first check fails, because the kernel makes cone's home 0755, not 0700:

  ```text
  AssertionError [ERR_ASSERTION]: cone's home is 0700 and its files are cone's
  + '755 1000:1000 /home/cone\n644 1000:1000 src/fmt.ts\n600 1000:1000 src/mine.ts\n'
  - '700 1000:1000 /home/cone\n644 1000:1000 src/fmt.ts\n600 1000:1000 src/mine.ts\n'
  ```

  With that line set aside (a scratch copy), cone reads root's 0600 `src/secret.ts` and Biome reports its formatting:

  ```text
  AssertionError [ERR_ASSERTION]: cone: biome check --colors=off src/secret.ts in /srv/proj: stderr
  + 'src/secret.ts format ━\n' +
  - 'src/secret.ts fs/io  INTERNAL  ━\n' +
  +   '  × Formatter would have printed the following content:\n' +
  -   '  × Permission denied (os error 2)\n' +
  ```

- **`users.mjs`'s expected output is native Biome 2.6.11's:** `@biomejs/cli-darwin-arm64` 2.6.11 (tarball sha256 `8926f552…`), run by node on the same layout as a user on macOS, with chmod 000 standing in for root's and ctwo's files and for the 0700 directories, gives the same stderr and rc for every refusal row, once the rule lengths, the timings, the scratch prefix and `os error 13` (WASI's EACCES is 2) are normalised.
- **`formatter-includes.mjs` on the published 2.6.10-1** (tarball sha256 `69d88746…`, slicc-kernel 1.176.2, users enforce) fails at its first row. 2.6.10 reports the files under the excluded directories:

  ```text
  AssertionError [ERR_ASSERTION]: check: only src/in.ts has a formatting diagnostic: excluded/skip.ts format ━━━…
  + 'excluded/skip.ts format ━\n' +
  - 'src/in.ts format ━\n' +
  …
  + 'Found 3 errors.\n' +
  - 'Found 1 error.\n' +
  ```

  Native `@biomejs/cli-darwin-arm64` 2.6.10 does the same, and its `check --write` formats all three files (`Fixed 3 files`). Native 2.6.11 gives the spec's output: `Checked 4 files`, `Found 1 error` for check, `Checked 2 files` for format, and `Fixed 1 file` with `excluded/skip.ts` and `src/excluded/deep.ts` left as they were.

## 2.6.11-2: /name and name are different files (slicc-kernel#2704, 2026-12-22)

- **What was wrong:** wasi-libc and Rust's std drop the leading slash, so the published 2.6.11-1 opens the working directory's `x.json` for `/x.json`. `biome format --write /x.json` rewrites the working directory's file and reports `Fixed 1 file`. biome turns `../../x.json` into a full name first, so names that lead to `/` go wrong too.
- **The change:** biome.wasm links a wasi-libc with homescoop's path lookup (`scripts/wasi-libc-paths.sh`), whose getcwd names the real working directory, 0001 no longer changes into it at start, and the command has `"preopenRoot": true`.
- **Negative:** 2.6.11-1 fails `cert/root-names.mjs` with 44 of 120 rows wrong (slicc-kernel 1.176.2, users enforced): 36 reads, 4 rewrites of the wrong file, 2 `--config-path=/name` and 2 where `/biome.json` isn't found. 2.6.11-2 passes all 120 on 1.176.2 and 1.208.0.
- **Not a negative:** `cert/cwd.mjs` passes on both versions; it guards the getcwd that replaces 0001's code.
- **Names with `..`:** biome shortens them before it opens a file, so `/none/../x.json` is `/x.json` even when `/none` doesn't exist. Native `@biomejs/cli-darwin-arm64` 2.6.11 does the same.
- **New for users:** biome finds a `/biome.json`, as on Linux. One that a user may not read is passed over, and biome uses the project's or its defaults.
- **Old kernels (known results, not passes):** the same 89 names as root on 1.30.0 and 1.34.1 give 0 wrong rows. On 1.29.2, which ignores `preopenRoot`, 60 are wrong, 30 of them right with 2.6.11-1: every name in `/` or that leads there fails with os error 76. That is why the package has its first kernel floor, `>=1.34.1`.
- **Known kernel limit, not a pass:** from 1.30.0 to 1.94.4 the kernel gives `preopenRoot` to a command started by its name or as `/usr/bin/<name>`, not to a wasm file started by its path in `node_modules` (measured with wasi-bat's wasm on 1.30.0, 1.34.1, 1.94.4 and 1.95.0). Started that way, names in `/` fail with os error 76; the working directory's file is not read. The package has no `bin` entry, so nothing starts it that way by itself. 1.95.0 gives it to both.
