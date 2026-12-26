# Negative proof (tree)

## Empty wasm

**Date:** 2026-10-16, slicc-kernel 1.102.6 `--users enforce`.
`prove-negative.mjs --package tree --spec users.mjs --users enforce` → FAIL
(`WebAssembly.compile(): BufferSource argument is empty`).

## users.mjs: -u owner names (#824)

`@ai-ecoverse/wasm-tree@2.3.2-2` (no `homescoop_slicc_wrap_pwd`, so
Emscripten's getpwuid stub answers "not found") fails users.mjs:

```
AssertionError [ERR_ASSERTION]: root: tree -pug names the owner (#824)
  '[drwxr-xr-x 0        root    ]  /tmp/tu' !== '[drwxr-xr-x root     root    ]  /tmp/tu'
```

Its permission cases pass on 1.102.6 (and so do 2.3.2-1's): the kernel
refuses the directories itself. 2.3.2-1 fails glue-by-path (0644 `bin/tree`).

## 2.3.2-5: the inherited-ignore and flock shims (homescoop#973, #947; 2026-10-17)

2.3.2-5 links the updated `shims/slicc` (#960). A `constructor(101)` in `slicc_signals.c` seeds `SIG_IGN` for each signal the kernel's `sliccKernel.sigInherited()` reports; on a kernel without the hook it changes nothing. A strong `flock()` in `slicc_libc_gaps.c` goes through the `env.__syscall_flock` import, which answers 0 without the kernel half (slicc-kernel#967 and #968). The built wasm now imports `env.slicc_sig_inherited_js`, and `env.__syscall_flock` where the program calls `flock`. The published 2.3.2-4 imports neither, so on a hooked kernel it can't see an inherited ignore, and its `flock` never conflicts. The program code is unchanged, and the specs pass on 2.3.2-4 as well. The build also gets #908's prefix maps and DWARF strip.

## 2.3.2-6: no stale kernel line (homescoop#847; 2026-10-20)

There's no behaviour change, so there's no failing negative to show. The README dropped `Certified on @ai-ecoverse/slicc-kernel 1.23.0`, while `cert/meta.json` says 1.102.6. `scripts/test/readme-cert-kernel.test.mjs` now checks every package with no STALE exceptions left.

## 2.3.2-7: shim drift (homescoop#1491; 2026-10-21)

2.3.2-7 links the updated `shims/slicc`: a failed posix_spawn `open()` file action returns its errno (#1302), an empty `envp` stays empty, getaddrinfo reads `/etc/hosts` first (#580), `slicc-env.js` builds the environment from the kernel's values only, and on kernels that don't answer uname(2) the node name comes from `/etc/hostname`, `HOSTNAME`, then `slicc`. On #1491, npm-parity found that the build differs from the published 2.3.2-6 in `bin/tree`, so this is a packaging bump. The package's own code is unchanged. The behaviour tests are `shims/slicc/test`'s spawn, resolve and uname tests.

## links.mjs: links, patterns and output rows (homescoop#1509, #1858; 2026-12-22)

The rows are new, but tree's code hasn't changed since 2.3.2-1. `links.mjs` passes on every published version (2.3.2-1 to 2.3.2-7) on slicc-kernel 1.102.6, and 2.3.2-7 passes on 1.78.0 and 1.206.3 too (all on the kernel's Node entry, users enforce). No older version lacks the behaviour, so `meta.json` has no `negatives` entry. Each row is shown failing below, on a deliberately broken build or fixture.

**Broken builds (native).** Upstream 2.3.2 from the recipe's pinned tarball (sha256 `6b941dd6…`), compiled with macOS `cc` and run through `links.mjs` with a host context (the commands run natively, `/tmp/tl` maps to a scratch directory, `tree /` to that directory). The unmodified build passes every row, and so does Homebrew's tree 2.3.2: the expected bytes are native tree's.

- Loop guard removed (`if ((*dir)->lnk && found)` → `if (0)` in `list.c`): `tree -l: follows far, the loop guard stops again -> ../top and lnk -> a` fails. tree follows `again -> ../top` sixteen times (`./far/again/far/again/…`), until macOS's 32-link path limit stops it, and reports `83 directories, 135 files`.
- `signal(SIGPIPE, SIG_IGN)` first in `main`: `tree / | head: ten lines, then SIGPIPE ends tree (141, as native)` fails with `0 0`, because tree ignores the closed pipe and lists everything.

**Broken fixtures (in the kernel).** Published 2.3.2-7 on slicc-kernel 1.102.6, each with one change to a copy of the spec:

- `touch dead` for `ln -s missing dead`: the plain row fails with `├── dead`, without `-> missing`.
- The name written decomposed (`zu\u0308rich.txt`): the plain row fails. The listing looks the same, but the bytes differ.
- `-P '*.txt' --noreport` without `--prune`: the row fails, because the empty `b` is kept.
- `-o` into the listed directory: the file lists itself (`listing.txt`, `5 directories, 6 files`), so `tree -o FILE: the file holds the plain listing` fails.
- `-X` under `LANG=C`: `tree -X` fails with `<?xml version="1.0"?>`, which has no encoding.
- The `LANG=C` row without `LANG=C`: it fails with the UTF-8 lines and the name as it is.
- No `/tmp/tl/bulk`: `tree /: 8782 bytes, too few to overfill a 64 KiB pipe`. Without the bulk, the head row still passed on the Node entry in three runs, but it would rest on timing. The bulk makes tree block on a full pipe, so SIGPIPE is certain.

## 2.3.2-8: a current Emscripten and libc (2026-12-23)

tree is built with Emscripten 6.0.9 and its libc, through `scripts/emscripten-6-env.sh`. The `cert` job runs `libc.mjs` on the published 2.3.2-7, which fails with `musl-qsort: FAIL bin/tree.wasm: … current qsort 0 time(s), want 1`. The spec's other rows pass there: they cover the new libc.

## 2.3.2-9: dates follow TZ (homescoop#3117; 2026-12-24)

`tree -D` and `--timefmt` show dates in TZ, through `shims/slicc/em6/slicc_tz.c`. The published 2.3.2-8 uses Emscripten's `localtime()`, which ignores `TZ` and takes the browser's time zone: `timezone.mjs` fails there with `TZ='Asia/Tokyo': …`, or already at `TZ='UTC'` in a browser with another time zone.
