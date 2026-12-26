# Negative proof (jq)

**Date:** 2026-10-07  
No SLICC patches on this package.

## Empty wasm

`prove-negative.mjs --package jq` → FAIL (`WebAssembly.compile(): BufferSource argument is empty`).

## Wrong-output case (in-spec)

`cert/basic.mjs` asserts `jq -n '1+1'` stdout is exactly `2\n` and that invalid
JSON exits non-zero. A build that always printed `0\n` or accepted bad JSON
would fail those asserts (covered by the positive assertions themselves).

## 1.8.2-4: no DWARF, no build paths (homescoop#908; 2026-10-17)

`node scripts/check-no-debug.mjs jq` (host-run's #908 check) fails on the published 1.8.2-3: 1 file(s) ship 2,001,053 bytes of DWARF.

The published 1.8.2-3 also has 2 occurrence(s) of the CI build directory `/tmp/homescoop-work` in bin/jq.wasm (`__FILE__` strings and DWARF), so the bytes depend on where it was built.

1.8.2-4 is built with `-ffile-prefix-map` (the checkout as `/src`, WORK as `/build`, PREFIX as `/prefix`), and host-run strips every wasm module, archive and object with `llvm-objcopy --strip-debug`. The name section stays, and check-no-debug asserts that no other section is lost. The package code is unchanged, so its specs pass on 1.8.2-3 too; the negative is the #908 check.

## 1.8.2-5: shim drift (homescoop#1491; 2026-10-20)

1.8.2-5 links the updated `shims/slicc`: a failed posix_spawn `open()` file action returns its errno (#1302), an empty `envp` stays empty, getaddrinfo reads `/etc/hosts` first (#580), `slicc-env.js` builds the environment from the kernel's values only, and on kernels that don't answer uname(2) the node name comes from `/etc/hostname`, `HOSTNAME`, then `slicc`. On #1491, npm-parity found that the build differs from the published 1.8.2-4 in `THIRD-PARTY-NOTICES.md` and `bin/jq`, so this is a packaging bump. The package's own code is unchanged. `THIRD-PARTY-NOTICES.md` also gains the slicc-shims section that every wasm linking the shims now carries (homescoop#1388). The behaviour tests are `shims/slicc/test`'s spawn, resolve and uname tests.

## 1.8.2-6: a sized initial heap (homescoop#1287; 2026-10-22)

jq.wasm is an Emscripten `-pthread` build (jq's configure adds it), so it has a shared memory and bulk-memory opcodes (58 memory.fill, 82 memory.copy) and check-threaded-heap lists it as a threaded bulk-memory module. It isn't a wasixcc build: the allowlist line's "wasixcc build; wasix-sysroot -40" was wrong, and Emscripten's sbrk already allocates from the initial pages, so no sysroot move is needed.

1.8.2-6 links `-sINITIAL_MEMORY` from recipe.yaml's `wasm.initial-memory` (64 MiB, from a 48 MiB measured peak) and drops its line from `scripts/threaded-heap-allowlist.txt`.

`cert/heap.mjs` runs 4 rounds of five jq workloads over 25,000 objects (2.7 MB of JSON), polling the process's VmSize from `/proc/<pid>/status`, and asserts the right output, 0 wasm traps and a VmSize that stays at 65,536 kB. On the published 1.8.2-5 (slicc-kernel 1.143.5) it FAILs: the memory starts at 16 MiB and grows to 28 MiB (generate), 40 MiB (select), 48 MiB (group_by, sort_by) and 17 MiB (--stream).

## cert/filters.mjs: the vendored Oniguruma and the command line (homescoop#1637; 2026-12-20)

Cert-only. These are coverage rows, so the published package passes them: 1.8.2-6 passes all 46 rows (138 assertions) on the cert kernel, the dev-pin slicc-kernel 1.205.7.

- **Upstream's output.** Each row's expected stdout, stderr and rc is what upstream jq 1.8.2 gives. I built it natively on macOS from the same tarball (sha256 `71b8d6e8…af3af`, `--with-oniguruma=builtin`) and ran the same spec through a stand-in `ctx` that spawns that jq: 138 of 138 pass.
  - Where the jq 1.8 manual has an example, the row is that example.
  - Elsewhere the row comes from upstream's `tests/onig.test`, `base64.test` or `jq.test`, or from the native run (the `\p{...}` classes, which no upstream test covers).
  - In the manual, the unmatched group in `match("foo (?<bar123>bar)? foo"; "ig")` shows `"length"` before `"string"`. jq 1.8.2 prints `"string"` first, and the row uses jq's order.
- **No Oniguruma.** Native jq 1.8.2 built with `--without-oniguruma`: FAIL, 63 of 138. All 21 regex rows fail with `jq: error (at <unknown>): jq was compiled without ONIGURUMA regex library. match/test/sub and related functions are not available.`, rc 5. The 25 command-line rows pass.
- **1.8.1-1 from npm**: FAIL, 1 of 138. Its runtime error reads `Cannot index number with string "a"`, where 1.8.2 says `Cannot index number with string ("a")`. The row follows upstream, so an upstream bump that changes the text shows up here.
- **Every row is live.** A one-line change that adds 1 to every row's expected rc fails 46 of 46 rows.

## 1.8.2-7: a current Emscripten and libc, and a nesting limit of 1,800 levels (2026-12-23)

jq is built with Emscripten 6.0.9 and its libc, as curl, git and cmake are. The `cert` job runs two specs on the published 1.8.2-6 (`negatives` in `meta.json`):

| Spec | Fails on 1.8.2-6 with |
| --- | --- |
| `deep.mjs` | `1800 nested arrays: jq -c . /tmp/jqdeep/in.json: stderr` |
| `libc.mjs` | `musl-qsort: FAIL bin/jq.wasm: … musl current qsort 0 time(s), want 1` |

`dates.mjs` is coverage for the new libc: 1.8.2-6 passes it too. `scripts/test/jq-build.test.mjs` fails on main, where `build.sh` uses emsdk 4.0.23.

## 1.8.2-8: the time zone and its name (homescoop#3008; 2026-12-24)

`strftime("%Z")` and `strflocaltime("%Z")` fail on the published 1.8.2-7 with `unknown system failure`, because Emscripten's `timegm()` and `localtime()` leave the zone's name empty. They also ignore `TZ`. The `cert` job runs `dates.mjs` there, which stops at `shtest: strftime names its zone`. 1.8.2-8 links `shims/slicc/em6/slicc_tz.c` and `slicc_timegm.c`.
