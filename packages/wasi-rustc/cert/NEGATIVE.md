# Negative proof (wasi-rustc)

## 1.98.1-5: the first CI-built release, on wasi-llvm and wasi-sdk 34 (#876)

**Date:** 2026-10-17. Under the cert lane's toolchain-refresh terms for #876, the NEGATIVE is the supply-chain one, and the behaviour must be the same.

**Supply chain.**
- 1.98.1-4 (npm latest) came from a `wasi-rustc-stable.yml` artifact: Rust from a git checkout, linked against a `wasi-llvm.yml` artifact chosen by run id, then packed and published by hand. It has no provenance or gitHead, and the recipe was `builder: retired` with `sha256: skip`. cert-review's root rule gives it INCOMPLETE ("unverifiable input").
- 1.98.1-5 comes from this recipe:
  - `rustc-1.98.1-src.tar.xz` by sha256;
  - the published, attested `@ai-ecoverse/wasi-llvm` 21.1.8-1 by sha256 (`sources.wasi_llvm`);
  - wasi-sdk 34.0 by sha256;
  - stage0 checked against `src/stage0`;
  - no stage or prebuilt path.
  At this head, `repack-input.mjs --package wasi-rustc` gives `attested: true`.

**Same behaviour (the fixed corpus, `cert/corpus.mjs`).** On 1.98.1-4, slicc-kernel 1.102.6, users enforce, it passes:

| program | 1.98.1-4 size (bytes) | output |
|---|---|---|
| hello world | 297,355 | `hello from rustc` |
| -O std::fs/env/process::exit | 310,721 | `args=["a", "b c"]`, `sum=2870 first=400`, rc 7 |
| a crate with a dependency (`--extern greet`) | 271,708 | `hello, slicc!`, `fib(25)=75025` |

It also checks that an out-of-bounds panic reports the index, that a missing source fails with rc 1, and that E0308 fails with rc 1. Every program imports only `wasi_snapshot_preview1` functions. `cert/users.mjs` passes on 1.98.1-4 too. ladder-pr runs both specs on 1.98.1-5; the PR body records its sizes (they may differ: a new clang and LLVM 21 for the host) and its import sets.

**The tool's import set** (`test/imports.mjs`): 1.98.1-4's `rustc.wasm` imports `env.memory`, `wasi.thread-spawn`, `wasix_32v1.fd_pipe`, `wasix_32v1.proc_spawn3` and preview1 (33 imports). The PR body has 1.98.1-5's list and the diff. Any new import must be one slicc-kernel implements on the cert pin (1.102.6) and on the kernel-compat floor.

**Known differences:** `rustc --version` was `rustc 1.98.1-dev` on 1.98.1-4, a git build with the default dev channel. The source tarball sets the stable channel, so 1.98.1-5 may print `rustc 1.98.1 (48a229cea 2026-09-01)`. The corpus accepts both.

## 1.98.1-6: LLVM Support's notices (homescoop#1086, 2026-10-19)

The published 1.98.1-5 against `test/notices.mjs`: **FAIL.** rustc.wasm carries LLVM Support code (its data holds `llvm_regexec() failed to match`; the function names are in wasi-rustc-names), but THIRD-PARTY-NOTICES.md has neither Henry Spencer's regex notice nor BLAKE3's or xxHash's. Those came only with wasi-llvm 21.1.8-2's share/licenses/llvm-support. 1.98.1-6 pins wasi-llvm 21.1.8-2 (same libraries, plus the notices) and adds them through `homescoop_notice_llvm_support`.

## 1.98.1-7: what a compile leaves and says (homescoop#953, #1237, #1087, 2026-10-20)

The published 1.98.1-6 against -7's `cert/hygiene.mjs` (slicc-kernel 1.134.3, users enforce): **FAIL, 7 of 11 assertions.**
- **Leftovers:** a plain `rustc hi.rs -o hi.wasm` leaves `hi.*.rcgu.o` (×2) and a `rustcXXXXXX` dir, and every compile adds more. The cause is 0004's `std::process::exit(status)` straight after the in-process LLD call, which skips link_binary's cleanup and the TempDir drop.
- **LTO:** `-C lto=fat` and `-C lto=thin` exit 1 with nothing on stdout or stderr.
  - `RUSTC_LOG=info` shows fat LTO stopping at `linking "adler2-…rcgu.o"`: `LLVMRustLinkerAdd` failed, and rustc reports that as `LlvmError::LoadBitcode` through the shared emitter, on the main thread inside `catch_fatal_errors`.
  - 0015's WASI `raise` ran the session's finish and exited without draining that emitter. 0016's finish drains it first, so the cause is printed.
  - The same std bitcode (`.llvmbc` extracted from -6's rlibs) links natively with LLVM 21's llvm-link, so the root cause is in the wasm-hosted LLVM. -7's first CI build printed it: `failed to load bitcode of module "adler2-…": Unknown attribute kind (105) (Producer: 'LLVM22.1.8-rust-1.98.1-stable' Reader: 'LLVM 21.1.8')`. std was compiled by the stage rustc with Rust's in-tree LLVM 22, and rustc.wasm links wasi-llvm 21. `-C lto=thin` stayed silent, because ThinLTO's error comes from a worker thread. 0017 refuses fat and thin LTO on the main thread before codegen, naming the reason. A wasi-llvm 22 would make LTO work.
- **Dependencies:** `slicc.dependencies` is `["@ai-ecoverse/wasm-clang"]`.

## 1.98.1-8: the malloc refresh and the initial heap (homescoop#1287, 2026-10-21)

There's no published negative for the trap: the race (slicc-kernel#1172) didn't show in the row with 1.98.1-7, and it hits 5–12% of rounds only under heavier allocation (azw9's canary, wasi-pnpm's loop). The row is a guard. Its measurement is new: rustc.wasm's VmSize stays at its 11.5 MiB initial memory, because the main thread only waits while rustc works on a spawned thread, so the peak comes from `HOMESCOOP_WASM_PEAK` in the allocating thread. The first -8 CI build gave hello world 161 MiB, a 400-function `-O` 281 MiB, and a 1500-function one 675 MiB debug and 1.7 GB at `-O`. Hence 192 MiB, for small compiles; bigger ones grow under the refresh.

## 1.98.1-9: a failed link cleans up; LTO on an rlib (homescoop#1439, #1464, 2026-10-21)

The published 1.98.1-8 against -9's `cert/hygiene.mjs` (slicc-kernel 1.134.3, users enforce): **FAIL, 3 of 18 assertions.**
- **A failed link:** a link that fails on an undefined extern leaves `link.*.rcgu.o` (×2) and a `rustcXXXXXX` dir. 0016 raised the link failure as fatal, and on WASI 0015's fatal exit skips link_binary's cleanup.
- **LTO on an rlib:** `rustc -C lto=fat --crate-type rlib lib.rs` exits 1 with 0017's refusal (on -6 it built), and leaves an `rmetaXXXXXX` dir.

0018 reports the link failure as a plain error, so link_binary cleans up before the driver aborts, and 0017 now refuses only crate types that link upstream bitcode (bin, dylib, cdylib, staticlib).


## 1.98.1-10: a refused -C lto with an rlib among the crate types cleans up (homescoop#1543, 2026-10-21)

The published 1.98.1-9 against -10's `cert/hygiene.mjs` (slicc-kernel 1.134.3, users enforce): **FAIL, 1 assertion.** `rustc --crate-type rlib,cdylib -C lto=fat --crate-name lt lib.rs` exits 1 with 0017's refusal (both pass), but `ls -A` shows `lib.rs rmetaKqZb8B`. With an rlib among the crate types, metadata is encoded into an `rmetaXXXXXX` temp dir in the output directory before codegen starts, and 0017's refusal came at the start of codegen; on WASI, 0015's fatal exit skips the temp dir's drop.

0019 moves the refusal (same condition, same message) from `start_async_codegen` to `start_codegen`, before `encode_and_write_metadata`, so a refused build has written nothing. It applies only when codegen runs, as before (`--emit metadata` and `-Z no-codegen` aren't refused).

## Cert coverage gaps (homescoop#1074, 2026-12-21; cert-only, 1.98.1-10 certified as published)

These runs used published tarballs against this PR's specs on slicc-kernel 1.134.3 with users enforce. `run.mjs --soft` counts every assertion. 1.98.1-10 passes all of them.

- **`cert/hygiene.mjs`:**
  - 1.98.1-6 fails 16 of 31 assertions. `-O -C lto=fat` and `-C lto=thin` exit 1 with nothing on stderr (no 0016 or 0017). Every compile leaves `*.rcgu.o` and `rustcXXXXXX`. The failed link leaves `link.*.rcgu.o` (×2) and `rustcXXXXXX`. Each of the three refused mixed crate-type builds exits 1 without saying why and leaves `rmetaXXXXXX`, or `liblt.rmeta` for `--emit=metadata,link`. `slicc.dependencies` is wasm-clang. The `-C lto=fat` rlib still builds and links into a program that prints `add=42`, but it leaves objects behind.
  - 1.98.1-8 fails 9 of 31. The failed link leaves `link.*.rcgu.o` (×2) and `rustcXXXXXX`. `-C lto=fat --crate-type rlib` is refused, so no rlib is written and no program links. The three mixed builds leave `rmetaXXXXXX`, `rmetaXXXXXX` and `liblt.rmeta`.
  - 1.98.1-9 fails 3 of 31. `rlib,cdylib -C lto=fat` leaves `rmetaXXXXXX`, `rlib,staticlib -C lto=thin` leaves `rmetaXXXXXX`, and `rlib,cdylib -C lto=fat --emit=metadata,link` leaves `liblt.rmeta`.
- **`cert/procmacro.mjs`:** 1.98.1-4 fails 13 of 19.
  - Undefined `pthread_join` (and `pthread_attr_init` for the std::thread programs) fails the `cargo test --no-run` build, `rustc --test`, the std::thread::spawn link and the Builder::spawn link (homescoop#1043).
  - The cargo proc-macro build passes on 1.98.1-4.
  - The run used a draft that found the rustc proc macro's output with `ls`. 1.98.1-4's leftover objects (#953) confused that lookup, which accounts for 3 of the 13 failures. The committed spec names `hello.wasm`, which 1.98.1-4 writes.
- **`cert/heap.mjs`:** 1.98.1-7 fails 3 of 38. It has no `HOMESCOOP_WASM_PEAK`, so neither hello world's heap nor the 1000-function rounds' growth past the initial heap can be shown. It exits 0 with 0 traps on every round, as 1.98.1-8's row already recorded for the trap.
- **`test/imports.mjs`** (host only): 1.98.1-7 and 1.98.1-6 fail with `its initial 11.5 MiB is not recipe.yaml wasm.initial-memory 192MiB`. A fixture `rustc.wasm` that imports a shared `env.memory` of 192 MiB with a 2 GiB max fails with `its max 2048 MiB is not 4 GiB`. The same fixture with a 4 GiB max passes.
- **`cert/corpus.mjs`, `rustc -g -C opt-level=2`:** no published version lacks this. 1.98.1-4 passes all 36 corpus assertions: its dbg.wasm is 300,639 bytes with `.debug_info`, against 120,191 bytes on 1.98.1-10.
- **0012, the proc macro:** 1.98.1-0 is the only published 1.98.1 without 0012. Its rustc.wasm imports nothing from `wasix_32v1` (no `proc_spawn3`), and it links through wasm-clang. Running the spec on it in the browser is parked: local browser runs are off on the build host, and CI certifies only the PR's own tarball.

**In CI (homescoop#2705):** `cert/meta.json` `negatives` runs these rows against the published versions in the PR's `cert` job. CI runs without `--soft`, so a spec stops at its first failed assertion. hygiene.mjs and heap.mjs are ordered so that this first failure is the #1074 row on each version:
- hygiene.mjs runs the `-O -C lto` refusal first, in its own directory.
- The three refused mixed builds are checked with one assertion that lists every leftover.
- heap.mjs checks hello world's heap last.

The `rustc --test` and std::thread rows moved from procmacro.mjs into `cert/threads.mjs`, so that 1.98.1-0's first failure in procmacro.mjs is the proc macro. The entries:
- 1.98.1-9 `hygiene.mjs`: the three refused mixed builds leave `rmetaXXXXXX`, `rmetaXXXXXX` and `liblt.rmeta`.
- 1.98.1-8 `hygiene.mjs`: the failed link leaves `link.*.rcgu.o` (×2) and `rustcXXXXXX`.
- 1.98.1-6 `hygiene.mjs`: `-O -C lto=fat` exits 1 with nothing on stderr.
- 1.98.1-7 `heap.mjs`: the 1000-function debug compile shows no growth past the initial heap (0 MiB), or traps.
- 1.98.1-4 `procmacro.mjs` and `threads.mjs`: the `cargo test` build and the std::thread link fail on undefined `pthread_join` and `pthread_attr_init`.
- 1.98.1-0 `procmacro.mjs`: predicted, not run before CI. The cargo build with a local derive fails because wasm32-wasip1 refuses the proc-macro crate type: ``cannot produce proc-macro for `hello v0.1.0 …` ``.

`test/imports.mjs` is a host `ci` command, not a browser spec, so its 1.98.1-7 and -6 rows and the 2 GiB fixture stay as recorded above.

## 1.98.1-11: /name and name are different files (slicc-kernel#2704, 2026-12-23)

- **What was wrong:** wasi-libc and Rust's std drop the leading slash, so the published 1.98.1-10 compiles the working directory's `x.rs` for `rustc /x.rs`, and `-o /x.wasm` and `--out-dir /out` write into the working directory and exit 0.
- **The change:** rustc.wasm links a wasi-libc with homescoop's path lookup (`scripts/wasi-libc-paths.sh`), and the `rustc.wasm` command has `"preopenRoot": true`. No patch changes.
- **Negative:** 1.98.1-10 fails `cert/root-names.mjs` with 26 of 135 rows wrong (slicc-kernel 1.195.3, users enforced): 22 reads and 4 writes.
- **The kernel floor:** `>=1.195.3`, the package's first, and the cert runs on it (1.134.3 before). `bin/rustc` starts rustc.wasm by its path in `node_modules`, and kernels before 1.95.0 don't apply `"preopenRoot"` to that. 1.195.3 is also the first kernel that asks for search permission on a folder before it follows `..` out of it.
- **Not a negative:** the rows for the working directory in the debug info pass on 1.98.1-10 too. 0013 takes it from `PWD`, and the shell that runs `bin/rustc` corrects a stale one first.
- **Not changed:** programs that rustc compiles link the stock wasm32-wasip1 libc in `lib/rustlib`, so `/name` in them is still `name` in the working directory, as with upstream's rustc.

## 1.98.1-12: the same for the programs rustc builds (slicc-kernel#2704, 2026-12-23)

- **What was wrong:** programs built with 1.98.1-11 link the stock wasi-libc. In slicc they open the working directory's `x` for `/x`, open `/tmp/x` for `tmp/x`, and write `/x` into the working directory. `current_dir` answers whatever folder `PWD` names, and `/` when it names none.
- **The change:** the libc in `lib/rustlib/wasm32-wasip1` gets homescoop's path lookup with `--for-programs`, and patch 0013 is gone. A program decides once, at its start, from what the host grants. The new rules hold only if `/` is granted and `.` comes after it, which is slicc's order; that is where upstream's lookup opens the working directory's file for `/name`. Everywhere else it follows upstream's rules.
- **Negative:** 1.98.1-11 fails `cert/compiled-names.mjs` with 49 of 194 rows wrong (55 of 212 since 1.100.1-1) (slicc-kernel 1.195.3, users enforced).
- **Both parts are needed:** 1.98.1-11 with only the libc replaced still fails 13 rows, all of them `current_dir`.
- **A package command without `"preopenRoot"`:** slicc doesn't grant it `/`, so a program built with 1.98.1-12 follows upstream's rules there: `/name` is the working directory's, and `current_dir` is `/`. With 1.98.1-11 it was the folder in `PWD`. The README says what to set.
- **Other hosts:** the pull request has the table for wasmtime, wasmer and Node. A host that grants `/` and then `.` gets the new rules too; there `current_dir` fails unless `PWD` names the folder.
- **wasi-cargo** still builds with 0013, now `patches/rust-std-cwd-from-pwd.patch` in its own folder, so `cargo.wasm` doesn't change.

## 1.100.1-1: Rust 1.100.1, and the lost change of folder (homescoop#3202, 2026-12-24)

- **What was wrong in 1.98.1-12:** a program that isn't granted `/` in slicc's order and calls `chdir("/folder")` before its first relative path stayed where it was. The call reported success. The first relative path set the working directory back to its start value.
- **The fix:** `chdir` in the `--for-programs` variant of `scripts/wasi-libc-paths.c` marks the working directory as known, and settles the rules before it reads the path. The strict library, which our own tools link, is byte-identical to before.
- **Negative:** 1.98.1-12 fails `cert/compiled-names.mjs` with 4 of 212 rows wrong, all for a package command without `"preopenRoot"`.
- **Why it was missed:** the comparison with upstream's libc was random, and hardly ever started with a `chdir` to an existing absolute folder. `scripts/wasi-libc-paths-check.mjs` now runs in every build and tries all orders of up to three calls. On 1.98.1-12's library it finds 899 differences.
- **Changed messages:** Rust 1.100 says `couldn't find file` and `permission denied when opening file` for a source it can't open. `root-names.mjs` and `users.mjs` read both wordings where older versions need them.
- **Proc macros:** Rust 1.100 refuses them for wasm targets without `-Zwasm-proc-macros`, its own experiment. Patch 0012 keeps ours working without the flag.

## 1.101.0-1: Rust 1.101.0, and sleeping through the kernel (2026-12-30)

- **rustc's threads sleep through the kernel.** In Safari and the Mac app, long builds with many threads could use up the page's memory: a worker that sleeps in `memory.atomic.wait32` keeps WebKit from finishing a garbage collection. slicc-kernel 1.230.3 and newer handle that for sleeps through `wasix_32v1.futex_wait` (slicc-kernel#3146). `scripts/wasi-futex-wait.c` is the hook for that in wasi-libc, and patch 0020 sends std's own sleeps to wasi-libc.
- **Older kernels** have the import too, and nothing changes there: the floor stays at 1.195.3. If the kernel refuses a sleep, the hook tries up to ten times and then uses the old instruction. A kernel can refuse in the moment after another thread has grown the memory.
- **Compiled programs don't change.** They link the library for `wasm32-wasip1`, which has no threads.
- **Its negative:** 1.100.1-1 fails `cert/sleep.mjs` at the missing import.

## 1.101.0-2: build scripts can start programs (homescoop#3427, 2026-12-30)

- **What was wrong:** crates whose build script runs `rustc --version`, such as libc, num-traits and rustversion, didn't build. cargo compiles build scripts for `wasm32-wasip1`, and std can't start programs there. Of the 1,000 most used crates, 71 have a build script or a macro that can start a program; 60 of those build for `wasm32-wasip1` on a normal computer, and 29 did in slicc.
- **The change:** std's process code for `wasm32-wasip1` calls a few functions that std itself defines as weak. They answer "unsupported", so a program behaves and imports as before. `slicc-process.o` has versions that ask the kernel through `wasix_32v1` and `slicc_fs`. wasi-cargo 0.102.0-2 links it into build scripts and proc macros, which run only in slicc. With a trial build, 57 of the 60 crates build; the other three need a C compiler.
- **Weak functions in std, not in wasi-libc:** a program linked with another libc still links. They are in assembly, because rustc exports every `#[no_mangle]` function of std from each WebAssembly program.
- **Programs that start nothing:** the same imports, exports and output as with a std built without 0021. Of 20 builds (five programs, four sets of flags), a stripped one grew by 152 to 614 bytes and one with names by 348 to 1,265. A program that calls `Command` grows by 43 to 50 KB and also imports `poll_oneoff`, though it still can't start anything.
- **Permission bits:** WASI's file status has none, so `readonly()` says yes for every file. autocfg asks it about its output folder. With `slicc-process.o`, `metadata()` has the file's real mode.
- **Negative:** 1.100.1-1 fails `cert/process.mjs`, because it has no `slicc-process.o`.

## 1.101.0-3: rustc.wasm is built with wasi-sdk 35 (homescoop#3283, 2027-01-01)

- **A toolchain change only:** the same source and patches. LLVM comes from wasi-llvm 22.1.8-2, which is built with wasi-sdk 35 too.
- **Compiled programs keep wasi-sdk 34's libc,** as in Rust's own release (`toolchain.program_wasi_sdk`; the build stops if Rust's release names another SDK). I tried 35's with 1.101.0-2 on slicc-kernel 1.195.3, with 24 builds of six programs. All of them did the same as before, but each imported one or two more WASI functions (`fd_filestat_get`, `poll_oneoff`). Without `strip`, each grew by 208 to 250 KB, because 35's libc has debug info; with it, by 0.7 to 1.5 KB.
- **No negative:** nothing that a program or a user can see changes.
