# Negative proof (wasi-pnpm cert/, homescoop#478, #522)

**Date:** 2026-10-16. `cert/install.mjs` ran on slicc-kernel 1.94.0 with users enforce (macOS arm64 builds, `--soft`). On 12.9.1-9 every case passes, in 43 s.

## 12.9.1-8 (no 0002): build paths in pnpm.wasm (#522)

On the published 12.9.1-8, every behaviour case passes, and the build-path check fails:

```text
install.mjs:121    pnpm.wasm contains a build path ("/home/runner")
install.mjs:121#3  pnpm.wasm contains a build path ("homescoop-work/pnpm-")
```

It carries pnpm-cli's `CARGO_MANIFEST_DIR`, `/home/runner/work/_temp/homescoop-work/pnpm-5dafb098…/pnpm/crates/cli`. It also carries 7 `/home/runner/.cargo/registry/…/tree-sitter-0.26.9/…` paths, the `__FILE__` of tree-sitter's C asserts. 12.9.1-9 has neither: 0002 removes the first, and `TARGET_CFLAGS=-ffile-prefix-map=…` remaps the second. A local build has 561 `/cargo/registry/…` paths and no host path, and `build.sh`'s new strings check refuses any that comes back.

## Without 0001 (parking_lot_core's `nightly` feature)

A build of the same tree without 0001 links the panicking wasm parker. The cert fails at the 0001 check:

```text
install.mjs:122  pnpm.wasm links parking_lot_core's panicking wasm parker (0001 missing)
```

The installs alone don't catch it. In this harness, the spec's three 30-package installs never made a lock park, and neither did a stress run of three 200-package installs with 8 files each and 0–40 ms of registry latency per response. All of them passed without 0001. So 0001's runtime trap (the original reason for the patch) stays covered by the string check and by build.sh.

That build also showed that build.sh's old parker check, `strings … | grep -q …` under `set -o pipefail`, never fired. grep's early exit kills `strings` with SIGPIPE, and the pipeline then reads as "no match". The build without 0001 passed the check (`old-guard-MISSED`). The check now greps to `/dev/null` and catches it.

## Empty wasm (spec not vacuous)

`prove-negative.mjs --package wasi-pnpm` fails at the first `pnpm --version`.

## 12.9.1-10: function names for a trap (2026-10-18)

The published 12.9.1-9 against 12.9.1-10's `install.mjs` (slicc-kernel 1.94.0, users enforce, `--soft`): **FAIL, 10 of 52 assertions.** There is no `bin/pnpm.wasm.names`, and pnpm.wasm has a `name` section of generated names only (`f4998` for function 5000: build.mjs's wasm2wat `--generate-names --no-debug-names` / wat2wasm `--debug-names` round trip). Under `SLICC_WASM_BACKTRACE=1`, SLICC then names no frame: the kernel reads a sidecar only for a module without a name section. That is why bios's `pnpm: wasm trap in thread 4: memory access out of bounds` named nothing.

A local 12.9.1-10-style build (same tree; macOS, so not byte-identical to CI's) passes. names.py found 32445 function names, plus the 2 imports, and checked that the exports `_start`, `malloc`, `free`, `wasi_thread_start` and `__wasm_init_tls` carry their own names at their instrumented indices.

## 12.9.1-11: no half-there packages during an update (homescoop#1128, 2026-10-18)

The published 12.9.1-10 against 12.9.1-11's `cert/update-readers.mjs` (slicc-kernel 1.124.2, users enforce, `--soft`, slicc-heavy): **FAIL.** The observations:
- `big 240 1.0.0` 665 times, `big 260 2.0.0` 7 times and `big torn` once (a sample that raced the rename, allowed);
- **`big` half there 30 times, with 0 to 234 files in lib/ and package.json still present:** upstream's stage_and_swap deletes the old tree file by file before the new one is renamed in;
- `fresh absent` 470 times and `fresh 200 1.0.0` 73 times;
- **`fresh` half there 160 times, with 0 to 200 files and no package.json:** a new package is populated in place.

A sample reads package.json, lists lib/, then reads package.json again. If the two reads disagree or the directory has gone, it counts as `torn` (the reader raced a rename). Otherwise a wrong file count, or a missing package.json, counts as half there. The spec also measures the kernel's own directory rename first: 10 plain `mv`s of a 240-file directory under the same poller. slicc-kernel moves a directory in one step where the browser can (FileSystemHandle.move), and otherwise copies it, which a reader can see half done. That window is the kernel's, and pnpm may add none: a package may be seen half there at most `ceil(mvHalf/10 × 3) + 2` times. The `+ 2` is for the kernel's directory rename, #1212 (slicc-kernel#1122): Chrome 156 OPFS has no directory `move()`, so the kernel copies the tree file by file, and a sample can land mid-copy even when the baseline caught none. CI's mv baseline was 0 of 240, yet 12.9.1-11 showed one sample of `big` with 174 of 260 files and no package.json. Locally the baseline was 0 of 296 samples. 12.9.1-10 fails with big half there 37 times and fresh 167.

12.9.1-11's patches/0004 renames the old tree aside, renames the staged one in and only then deletes the old one, and it stages a new package before renaming it into place. The pnpm deps-restorer crate's own unit tests pass with the patch (633 of 633, host `cargo test -p pnpm-deps-restorer --lib`). Upstream's RemoveExisting test (a failing remove_dir_all before the swap) is replaced by one checking that an unremovable old tree no longer fails the swap.

## 12.9.1-12: the process umask and fewer mode calls (2026-10-19)

The published 12.9.1-11 against 12.9.1-12's `cert/modes.mjs` (slicc-kernel 1.124.2, users enforce, `--soft`): **FAIL, 3 assertions.** Under `umask 077`, `node_modules/tool/bin/tool`, `lib/a.js` and `package.json` came out 755, 644 and 644. The host's `pnpm_fs.umask` answered 022 whatever the process had. pnpm computes a copied file's mode from that answer, and its post-copy `fchmod` then widened what the kernel had created under 077.

The same tarball with only 12.9.1-12's `host/pnpm-host.mjs` (the umask read from the kernel, `proc-umask`, once per process) gives 711/600/600 and passes. The 711 is pnpm's bin linking adding `+x`. patches/0005 (the lookups the KC's trace counted: the shard mode once per directory, no per-file `fstat`/`fchmod` once the kernel is seen to apply creation modes) must give the same modes, which the -12 build is certified on.

## 12.9.1-13: 0004 dropped (homescoop#1127's loop, 2026-10-19)

Not a negative proof but the reason for this release. pnpm-agent-loop run 39181721981 ran 12.9.1-11 on slicc-kernel 1.124.2: bios's agent lockfile, 8 shards of 40 rounds each, under users enforce. **41 of the 160 rounds that reported failed**, every one with `failed to rename staging directory "…/node_modules/openai_pacquet-stage_…" to "…/node_modules/openai": Operation timed out (os error 73)`. There were no wasm traps. On this kernel and Chrome 156 OPFS, a directory rename is a file-by-file copy (slicc-kernel#1122, partly addressed in 1.126.1), and for openai's tree the synchronous call ran out of time. 12.9.1-10 had no rename there. So 12.9.1-13 drops 0004, keeps 12.9.1-12's umask and mode-call fixes, and moves update-readers.mjs to stress/. homescoop#1128 is open again for a design that needs no directory rename.

## 12.9.1-14: kernel copies and 256 MiB of initial memory (homescoop#1127, 2026-10-19)

- **#1127:** pnpm-agent-loop run 39204855613 ran 12.9.1-13 on kernel 1.124.2 (CI Linux Chromium, users enforce) and got **11 traps in 240 rounds**: `pnpm: wasm trap in thread 3..6: memory access out of bounds`. All were warm-store rounds, on rayon workers in `pnpm_tarball::prefetch::prefetch_cas_paths_blocking`, and each was the first write into a fresh allocation. 12.9.1-13 imports 68 pages (4.3 MiB) of memory and grows it constantly there; 12.9.1-14 imports 4096 pages. The kernel lane is checking the browser side (`--no-sandbox` on Linux, and V8's trap handler). The loop on 12.9.1-14 is the comparison.
- **0006:** there's no behaviour to refuse; this is a speed change. On cert kernel 1.128.0 every install spec copies through `ctx.fs.copyFile`, and modes.mjs and large-package.mjs must hold as on 12.9.1-13. `test/pnpm-host.test.mjs` checks ENOSYS, EEXIST, EXDEV and EINVAL.

## 12.9.1-15: the project directory and the pin (patches/0007, 0008; thr_r75dacjwyi, 2026-10-19)

The published 12.9.1-13 against `cert/project-dir.mjs` (slicc-kernel 1.128.0, users enforce, as root with a `/node_modules`, `--soft`): **FAIL, 6 of 9 assertions.**
- `pnpm add tiny` in `/tmp/empty`, which has no package.json, exits 1 with `ERR_PNPM_PACKAGE_MANIFEST_IO_ERROR … No such file or directory (os error 44)`, and `/tmp/empty/package.json` has no `tiny`. pnpm walked up to `/`, whose `node_modules` is a project marker.
- `pnpm init`, with a registry whose latest pnpm is 99.0.0, pins `packageManager: pnpm@99.0.0` and `devEngines.packageManager: {version: 99.0.0, onFail: download}`. The next `pnpm add tiny` fails with **`ERR_PNPM_UNSUPPORTED_RUNTIME` × This WebContainer runtime cannot install or switch to pnpm v99.0.0**, the live seven's error (there it was 12.14.0).

A local build of 12.9.1-15 (macOS, the same patches) passes all 9. pnpm resolves its own pin, the running 12.9.1, from the default registry whatever `--registry` says, so the spec's stub answers registry.npmjs.org's `/pnpm` too (12.9.1 and 99.0.0). 0007 pins the running pnpm on wasm, and 0008 stops the prefix walk below `/` unless pnpm runs in `/`.

## 12.9.1-17: the initial heap from the measured peak (homescoop#1287, 2026-10-20)

This is a sizing change, so there's no behaviour to refuse. pnpm-agent-loop run 39330831811 (12.9.1-16, kernel 1.124.2, hosted, 120 rounds, 0 traps) recorded pnpm's peak memory with the host's PNPM_SLICC_PEAK_FILE: **280 MiB** on cold-store agent installs, above -16's 256 MiB initial heap, and 96 MiB warm. recipe.yaml now records `wasm: { initial-memory: 320MiB, measured-peak: 280MiB, measured-by: … }`. build.sh links `--initial-memory` from it (recipe-env's WASM_INITIAL_MEMORY) and checks it in pnpm.wasm's import section. scripts/check-threaded-heap.mjs (#1287's guard) checks the linked size against the recipe, and wasi-pnpm leaves its allowlist. 0009's allocator refresh stays as the backstop.

## 12.9.1-18: the hoisted swap, gated on cheap directory renames (homescoop#1128, 2026-10-20)

The published 12.9.1-17 against 12.9.1-18's `cert/update-readers.mjs` (slicc-kernel 1.134.3, users enforce, `--soft`): **FAIL, 1 of 6 assertions.**
- The kernel's mv baseline shows 0 half-there samples in 312, so the kernel moves directories atomically for its readers.
- **`big` was seen half there 25 times** (0–234 files in lib/), against 405 complete 1.0.0 samples and 7 complete 2.0.0 ones. That's upstream's file-by-file delete before the rename.
- `fresh`, a package new to node_modules, was half there 81 times. It's still imported in place in -18 and is only logged.

12.9.1-18's 0010 renames the old tree aside and the new one in where the host's `directory_rename_cheap` says so (slicc-kernel >= 1.134.3 in /proc/version), and keeps upstream's path below that. That's the gate the 12.9.1-11/-12 timeouts called for.

## 12.9.1-19: a project's commands, a pinned project's registry, the notices (2026-10-20)

- **`cert/project-bins.mjs`** (homescoop#1247, #667): 12.9.1-18 (PR #1346's CI tarball) **fails 20 of 24 assertions** on slicc-kernel 1.134.3, users enforce. `npm run`/`pnpm run` in a project with a `file:` dependency exit 1 with "Lifecycle scripts cannot run in slicc yet": the host refused pnpm's re-run of itself (`process.spawn` of `/node_modules/@ai-ecoverse/wasi-pnpm/bin/pnpm.wasm install --verify-deps-before-run-install`). `pnpm exec hello-bin` and `pnpm hello-bin` fail the same way. `npx hello-bin` exits 127 ("not installed"). With -19's host and npx shim on the same pnpm.wasm, it passes.
- **`cert/pinned-registry.mjs`** (homescoop#1256) documents upstream behaviour and passes on -18 too. That's not a fix but the README's "A private registry and the pin", checked: pnpm's own pin resolves from the user's registry settings only (pnpm-config's `build_package_manager_bootstrap` takes the trusted `.npmrc` files and `pnpm_config_*`; the CLI's `--registry` and the project's `.npmrc` don't reach it).
- **Notices** (homescoop#1325): `grep -c tokio THIRD-PARTY-NOTICES.md` is 0 in 12.9.1-18, which ships upstream's Yarn notices only.

## 12.9.1-20: a failed update keeps the old package; node-shebang bins (homescoop#1384, #1441, 2026-10-21)

- **`cert/swap-edges.mjs`:** the published 12.9.1-19 on slicc-kernel 1.132.1 (below 0010's gate) **fails**.
  - The update over a read-only entry exits 1 ("… prior to swap: Permission denied") and leaves `node_modules/big` as `0 1.0.0`: lib/ was deleted, and only package.json and the read-only directory are left.
  - With -20, the update succeeds on 1.132.1 and 1.134.3 alike: the old tree is renamed aside. The aside copy can't be deleted (the read-only entry), so a `big_pacquet-stage_*` sibling holding the old tree stays in node_modules. (This said "with a warning"; there was none, and no later install removed it: homescoop#1532, fixed in 12.9.1-21.)
- **`cert/project-bins.mjs`:** 12.9.1-19 fails both new assertions.
  - `pnpm exec jsbin` says only "could not start: ENOENT".
  - `npx jsbin` gives "/usr/bin/env: bad interpreter" (126).


## 12.9.1-21: a leftover old tree is named and cleaned up (homescoop#1532, 2026-10-21)

The published 12.9.1-20 (npm latest) against 12.9.1-21's `cert/swap-edges.mjs` (slicc-kernel 1.134.3, users enforce, `--soft`, slicc-heavy): **FAIL, 6 of 37 assertions.** The spec runs the flow twice, once with the default `node_modules` and once with `--config.modules-dir=www/mods`, and fails the same three in each (`:91`, `:95`, `:102`):
- The update to big@2.0.0 succeeds (`50 2.0.0`), and `big_pacquet-stage_1_…_7` is left in the modules directory. stderr is empty: nothing names it.
- A second `pnpm install` while it's still read-only says "Already up to date" and nothing else.
- After `chmod -R u+w .`, `pnpm install` says "Already up to date" and the sibling is still there.

The rows that 12.9.1-20 passes too, and 12.9.1-21 must keep passing (Grok's review of the first version of 0012): `x_pacquet-stage_1_2_3`, a real dependency named like a stage directory, installs at 1.0.0, updates to 2.0.0 and survives every later install; a hand-made, unrecorded `node_modules/old_pacquet-stage_1_2_3` survives an install; with `modulesDir: www/mods`, a stage-named `mods/y_pacquet-stage_1_2_3` (where a per-project `<project>/<basename>` scan would have looked) survives.

12.9.1-21's 0012 names the leftover on stderr (` WARN  Could not delete the replaced copy of …/big (…). It stays at …/big_pacquet-stage_…; a later pnpm install removes it once it can be deleted.`) and records it in the modules directory's `.pacquet-stage-leftovers`. Every install that touches the modules directories reads the records of the root's and each project's (`project_modules_dir`, and the hoisted linker's `<project>/node_modules`), in the full install before its repeat-install check and in the CLI's own "Already up to date" fast path, and deletes only the recorded entries. (The first push hooked only the full install, and CI's swap-edges failed: an up-to-date install never reached the sweep. The second also deleted unrecorded stage-named entries; Grok's review showed that deletes a real package so named, then reports "Already up to date".) A native host build of pnpm-cli with 0012 ran the flow against a local registry, with the default modules directory and `--config.modules-dir=www/mods`: it warns on the update and on the up-to-date install while read-only, cleans up after the chmod, and the real `x_pacquet-stage_1_2_3` stays at 2.0.0. pnpm's deps-restorer unit tests pass with it (635 of 635, host `cargo test -p pnpm-deps-restorer --lib`). The unremovable-tree test checks the record, a sweep that still can't delete the tree (kept, still recorded) and one after the chmod (gone, record dropped). `sweep_removes_only_what_pnpm_recorded` covers recorded top-level and nested leftovers, unrecorded stage-named directories (kept), and record lines with `..`, `/` or no stage shape (never followed). `sweep_does_not_follow_a_symlinked_directory_in_a_recorded_path` checks that a recorded path through a symlink is skipped.

## 12.9.1-22: `package-import-method=auto` falls back to copy (patches/0013, homescoop#2570, 2026-12-19)

The published 12.9.1-21 against 12.9.1-22's `cert/import-auto.mjs` (slicc-kernel 1.134.3, users enforce, `--soft`): **FAIL, 11 of 14 assertions.** Both auto installs, `--package-import-method=auto` and `PNPM_CONFIG_PACKAGE_IMPORT_METHOD=auto` exported over `slicc.env`'s `copy` (`pnpm config get` says `auto`), exit 1 at the first file:

```text
failed to import "/home/bob/.local/share/pnpm/store/v11-wasm/files/c0/…" to "/home/bob/flag/node_modules/other/index.js": Operation not permitted (os error 63)
```

The rows 12.9.1-21 passes as well are the default, which stays `copy` (#2566), and `package-import-method=hardlink`, which still fails with os error 63, as upstream. A probe on slicc-kernel 1.205.3 gives the same. On wasm, `Auto` tries clone first (unsupported, so it moves on), then hardlink. OPFS answers `link` with EPERM, and before 0013 `is_link_permission_error` let only `cfg(unix)` move on to copy.

The #1187 rows are coverage of what 12.9.1-21 already does. On 12.9.1-21 and slicc-kernel 1.134.3 they pass: `cert/memory.mjs`, `cert/updates.mjs`, `cert/sweep.mjs`, `cert/workspace.mjs`, and `cert/modes.mjs`'s umask 000, 002 and 027 projects plus the offline reinstall in each project. `updates.mjs` and `sweep.mjs` pass on 1.132.1 too, as do `swap-edges.mjs`, `large-package.mjs` and `update-readers.mjs` (now `extra_kernels`). None of them is vacuous:
- **`memory.mjs` on 12.9.1-15: FAIL, 8 of 23.** The import is 4096 pages. The three allocator bodies, `__rust_alloc`, `__rust_realloc` and `__rust_alloc_zeroed` (97, 139 and 112 bytes), have neither `memory.size` nor `i32.const 0; memory.grow`. No peak file is written, because the host gained PNPM_SLICC_PEAK_FILE in 12.9.1-16. 12.9.1-21's bodies are 140, 177 and 147 bytes, with both instructions. A 12.9.1-21 install of one package peaks at exactly 335544320 bytes on every thread.
- **`sweep.mjs` on 12.9.1-20: FAIL, 10 of 42.** No update names its leftover, and nothing records one. The leftovers of the hoisted workspace and of `pnpm add` are never swept. A downgrade and `install --force` do remove the stage directory there, because pnpm re-links node_modules.

`cert/project-dir.mjs`'s "no new .tmp* file at /" check piped `ls -A /` through `grep`, which the cert doesn't install, so it could never fail (#1187). It now filters the listing in JS. On 12.9.1-13 it fails with the rest of project-dir.mjs, 7 of 11 assertions (it was 6 of 9). On 12.9.1-21 it passes.

The store-dir item of #2570 (#2571) isn't fixed in pnpm. slicc-kernel gives a WASI process these preopens: `.` (the cwd) and one for each top-level directory that exists at spawn, with no `/`. wasi-libc matches an absolute path whose first component has no preopen against `.`. So `pnpm install --store-dir /opt2/.store` in `/root/s` creates `/root/s/opt2/.store/v11-wasm/files/00`…`ff`. The host's `create_new` then opens the real `/opt2/…` and fails with os error 44. A plain Rust std program shows the same (`create_dir("/x")` in cwd `/root/w` makes `/root/w/x`). It is handed to the kernel as ai-ecoverse/slicc-kernel#2704, so no cert row pins it.

## 12.9.1-23: global commands and `/` (patches/0015 and 0016, 2026-12-22)

The `cert` job runs both rows itself (`negatives` in meta.json), each in its own kernel. The published 12.9.1-22 fails them here:

- **`cert/global-settings.mjs`:** `pnpm add -g` reads the current folder's workspace file.
- **`cert/root-workspace.mjs`:** as root, `pnpm -C /root/new add dep` from inside a workspace takes `/` for the workspace, and a file under `/node_modules` is gone. It exits 0. `install`, `install -r`, `update`, `prune`, `dedupe`, `rebuild`, `clean` and `purge` with `-C` do the same. As another user, or on a kernel with protected paths, they fail without a change under `/node_modules`.

12.9.1-22 passes `global.mjs`, `base-set.mjs`, `layers.mjs` and `in-place-update.mjs`. They pin down what has to stay the same.

## 12.29.0-1: pnpm 12.29 (homescoop#2847, 2026-12-22)

The `cert` job runs these rows itself (`negatives` in meta.json). The published 12.9.1-22 fails each at the line named here:

- **`cert/pins.mjs`:** a project pinned to pnpm@12.8.0 fails with `ERR_PNPM_UNSUPPORTED_RUNTIME`. 12.9.1-22 refuses every pin of another pnpm. Without patches/0014, 12.29.0 does the same to every project that 12.9.1-22's `pnpm init` made, since those are pinned to 12.9.1.
- **`cert/lockfile.mjs`:** a package that lists the same dependency under `dependencies` and `peerDependencies` has no `peerDependencies` in pnpm-lock.yaml. All other lines of the lockfile are the same.
- **`cert/pinned-registry.mjs`:** `--registry` doesn't reach the resolution of pnpm's own pin, so the command fails with registry.npmjs.org unreachable.
- **`cert/update-readers.mjs`:** a package new to node_modules is filled in place, so a reader sees it half there.
- **`cert/trust-lockfile.mjs`** (12.9.1-23): a plain install after one with `--trust-lockfile` says "Already up to date" and doesn't check the lockfile. A build of 12.29.0-1 without patches/0017 fails the same spec one step earlier: a repeat install with the flag prints `Progress: resolved 1, reused 1` and looks up every file of the packages in the store.
- **`cert/global-settings.mjs`** (12.9.1-23): `pnpm config get registry -g` prints the registry of the current folder's pnpm-workspace.yaml (homescoop#2910). Native pnpm 12.9.1 does the same, and 12.29.0 doesn't.
- **`cert/release-age.mjs`** (12.9.1-23): npm says "pin fresh@1.1.0 to install it" and prints no command. For a user whose config file sets `minimumReleaseAge`, pnpm refuses that pin.

`cert/directory-modes.mjs` has no older version to fail on: 12.9.1-23 never changed a directory's mode for pnpm. A `grant_directory_mode_beneath` that uses `ctx.fs.chmod`, or `ctx.fds.fchmod` on the opened directory, fails it on 1.132.1 and 1.209.1. On 1.132.1 `ctx.fds.fchmod` looks the path up again and changes the other directory.

12.9.1-22 passes `base-set.mjs`, `global.mjs`, `layers.mjs` and `in-place-update.mjs`. They pin down what has to stay the same.

The dropped patches 0001, 0002, 0010, 0011 and 0013 have no negative any more: their rows run on upstream's own code. A build of 12.29.0 without any patch (npm's @pnpm/wasm 12.29.0) has no `Parking not supported on this platform` string and passes `base-set.mjs`, `global.mjs`, `lockfile.mjs` and `in-place-update.mjs`. It fails `project-dir.mjs`: without 0008, `pnpm add` in a directory without a package.json acts on `/`, removes the packages in `/node_modules` and exits 1.

## 12.30.1-1: pnpm 12.30 (2026-12-24)

- **`cert/environment.mjs`** (12.29.0-1): a user's `pnpm_config_node_linker=isolated` changes nothing. pnpm 12.29.0 reads `PNPM_CONFIG_*` first, and this package sets four of those. A build of 12.30.1 without patches/0018 fails the same spec one step later, with `npm`, on slicc-kernel 1.209.1 and 1.222.5: pnpm takes the variable that comes later in the environment, and bash passes them on in no useful order.

## 12.31.0-1: pnpm 12.31 (2026-12-25)

The `cert` job runs these rows itself. The published 12.30.1-1 fails each:

- **`cert/undated.mjs`:** the registry leaves out the date of 1.0.0, and pnpm installs 1.2.0, a release of today, although `minimumReleaseAge` is 1440.
- **`cert/hooks.mjs`:** someone who sets `pnpm_config_ignore_scripts=true` still gets the pre and post scripts. The rows before that one pass: they pin down what has to stay the same.
- **`cert/workspace.mjs`:** two workspace projects have the same name and version, and pnpm links one of them.
- **`cert/lockfile.mjs`:** `--frozen-lockfile` writes the missing lockfile.

A build of 12.31.0 without patches/0019 fails `cert/hooks.mjs` at its first script (run 51763732525): `pnpm run build` prints `build` only, because this package presets `PNPM_CONFIG_IGNORE_SCRIPTS=true`.

## 12.31.0-2: SQLite without the extensions pnpm doesn't use (2026-12-29)

- **`cert/sqlite.mjs`** (12.31.0-1): pnpm.wasm has SQLite's FTS3, FTS5, R-Tree and dbstat. The `cert` job runs this row itself. Nothing else tells the two builds apart: pnpm uses none of the four, and `cert/in-place-update.mjs` passes in both directions.
