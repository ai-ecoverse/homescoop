# Negative proof (gzip)

**Date:** 2026-10-07  
No SLICC patches on this package.

## Empty wasm

`prove-negative.mjs --package gzip` → FAIL (`WebAssembly.compile(): BufferSource argument is empty`).

## Wrong-output case (in-spec)

`cert/checklist.mjs` asserts gunzip/zcat round-trip bytes and that corrupt
input exits non-zero.

## 1.15.0-5: the inherited-ignore and flock shims (homescoop#973, #947; 2026-10-17)

1.15.0-5 links the updated `shims/slicc` (#960). A `constructor(101)` in `slicc_signals.c` seeds `SIG_IGN` for each signal the kernel's `sliccKernel.sigInherited()` reports; on a kernel without the hook it changes nothing. A strong `flock()` in `slicc_libc_gaps.c` goes through the `env.__syscall_flock` import, which answers 0 without the kernel half (slicc-kernel#967 and #968). The built wasm now imports `env.slicc_sig_inherited_js`, and `env.__syscall_flock` where the program calls `flock`. The published 1.15.0-4 imports neither, so on a hooked kernel it can't see an inherited ignore, and its `flock` never conflicts. The program code is unchanged, and the specs pass on 1.15.0-4 as well. The build also gets #908's prefix maps and DWARF strip.

## 1.15.0-6: shim drift (homescoop#1491; 2026-10-20)

1.15.0-6 links the updated `shims/slicc`: a failed posix_spawn `open()` file action returns its errno (#1302), an empty `envp` stays empty, getaddrinfo reads `/etc/hosts` first (#580), `slicc-env.js` builds the environment from the kernel's values only, and on kernels that don't answer uname(2) the node name comes from `/etc/hostname`, `HOSTNAME`, then `slicc`. On #1491, npm-parity found that the build differs from the published 1.15.0-5 in `THIRD-PARTY-NOTICES.md` and `bin/gzip`, so this is a packaging bump. The package's own code is unchanged. `THIRD-PARTY-NOTICES.md` also gains the slicc-shims section that every wasm linking the shims now carries (homescoop#1388). The behaviour tests are `shims/slicc/test`'s spawn, resolve and uname tests.

## cert/nonroot.mjs: gzip as a user (homescoop#1182; 2026-12-20)

Cert-only. These are coverage rows, so the published package passes them: 1.15.0-6 passes all 25 assertions on the cert kernel, slicc-kernel 1.73.3, under users enforce. 1.15.0-1 and 1.15.0-4 pass them too.

- **`--users off`** (`run.mjs --package gzip --spec nonroot.mjs --users off --soft`, 1.15.0-6): FAIL, 16 of 25 assertions, all of them in the refusal rows and the checks after them. alice's `gzip -c /tmp/gzr` writes root's 0600 file to stdout, compressed, with rc 0 instead of `gzip: /tmp/gzr: Permission denied`, rc 1. bob's `gzip -c` of alice's 0600 file works, and so do his `gzip` and `gunzip` into her 0755 dir, so her `pub` and `pub2.gz` are gone and root's `gzip -k pub` finds no file.
- **1.13.0-1 from npm**: FAIL, 6 of 25. Its `gunzip` doesn't decompress (`gunzip: a.gz already has .gz suffix -- unchanged`), so the round trip and bob's `gunzip` row fail.
- **The messages are upstream's.** gzip 1.15's `write_err` prints `\ngzip: <output>: Permission denied` (with the leading newline) and exits 1 when it can't create the output. `progerror` prints `gzip: <input>: Permission denied` when it can't open the input.
- **Every assertion is live.** A wrapper around the spec breaks each expectation by one character: it appends `!` to each expected string, adds 1 to each expected rc and adds a line to each expected listing. With it, 25 of 25 assertions fail.

## 1.15.0-7: a current Emscripten and libc (2026-12-23)

gzip is built with Emscripten 6.0.9 and its libc, through `scripts/emscripten-6-env.sh`. The `cert` job runs `libc.mjs` on the published 1.15.0-6, which fails with `THIRD-PARTY-NOTICES.md names Emscripten 4.0.23, not 6.0.9`. The spec's other rows pass there: they cover the new libc.

Gzip -lv shows the date in TZ, through `shims/slicc/em6/slicc_tz.c`. The published 1.15.0-6 uses Emscripten's `localtime()`, which ignores `TZ` and takes the browser's time zone: `timezone.mjs` fails there with `TZ='Asia/Tokyo': …`, or already at `TZ='UTC'` in a browser with another time zone.

## cert/mtime.mjs: times of files opened through a folder (slicc-kernel#2904; 2026-12-24)

In slicc-kernel 1.197.8 to 1.222.5, a file opened relative to a folder lost the time set with `futimens()` when it was closed. `mtime.mjs` on the published package and the Node entry, with the package's glue: **FAIL** on 1.221.0 and 1.222.4 with `gzip d/f keeps the file's time`, pass on 1.222.6. With the kernel's own Emscripten runtime it passes on all three.
