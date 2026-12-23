# Negative proof (sed)

**Date:** 2026-10-07  
No SLICC patches on this package.

## Empty wasm

`prove-negative.mjs --package sed` → FAIL (`WebAssembly.compile(): BufferSource argument is empty`).

## Wrong-output case (in-spec)

`cert/checklist.mjs` asserts `sed -i` rewrites the file to `beta\n` and that
`sed e` on a pattern-space shell command prints `sed-e-ok\n`.

## streams.mjs (#683)

**Date:** 2026-10-16, slicc-kernel 1.102.6 `--users enforce`.

- `prove-negative.mjs --package sed --spec streams.mjs --users enforce` → FAIL
  (`WebAssembly.compile(): BufferSource argument is empty`).
- Wrong-output cases are in-spec: the 200,000-line output is compared byte
  for byte, as are the -i.bak / w / -z / symlink / /etc/passwd results.
- 4.10.0-1 (npm) passes streams.mjs as well (no behaviour was broken, #683);
  it fails glue-by-path (0644 `bin/sed`, `EACCES`).

## 4.10.0-4: no DWARF, no build paths (homescoop#908; 2026-10-17)

`node scripts/check-no-debug.mjs sed` (host-run's #908 check) fails on the published 4.10.0-3: 1 file(s) ship 874,324 bytes of DWARF.

The published 4.10.0-3 also has 1 occurrence(s) of the CI build directory `/tmp/homescoop-work` in bin/sed.wasm (`__FILE__` strings and DWARF), so the bytes depend on where it was built.

4.10.0-4 is built with `-ffile-prefix-map` (the checkout as `/src`, WORK as `/build`, PREFIX as `/prefix`), and host-run strips every wasm module, archive and object with `llvm-objcopy --strip-debug`. The name section stays, and check-no-debug asserts that no other section is lost. The package code is unchanged, so its specs pass on 4.10.0-3 too; the negative is the #908 check.

## 4.10.0-5: the shim's posix_spawnp searches PATH (slicc-kernel#1165, homescoop#1264; 2026-10-19)

4.10.0-5 links the updated `shims/slicc/slicc_spawn.c`. `posix_spawnp` was plain `posix_spawn`; it now searches PATH as execvp does. A candidate that isn't an executable regular file is skipped, and a bare name that isn't found anywhere still goes to the kernel catalog. On #1264, npm-parity found that the build differs from the published 4.10.0-4 in bin/sed.wasm, so this is a packaging bump. The package's own code is unchanged. The behaviour test is coreutils' `cert/spawnp-path.mjs` (`timeout`, the shim's one Emscripten caller that a cert drives).

## 4.10.0-6: shim drift (homescoop#1491; 2026-10-20)

4.10.0-6 links the updated `shims/slicc`: a failed posix_spawn `open()` file action returns its errno (#1302), an empty `envp` stays empty, getaddrinfo reads `/etc/hosts` first (#580), `slicc-env.js` builds the environment from the kernel's values only, and on kernels that don't answer uname(2) the node name comes from `/etc/hostname`, `HOSTNAME`, then `slicc`. On #1491, npm-parity found that the build differs from the published 4.10.0-5 in `THIRD-PARTY-NOTICES.md`, `bin/sed` and `bin/sed.wasm`, so this is a packaging bump. The package's own code is unchanged. `THIRD-PARTY-NOTICES.md` also gains the slicc-shims section that every wasm linking the shims now carries (homescoop#1388). The behaviour tests are `shims/slicc/test`'s spawn, resolve and uname tests.

## 4.10.0-7: shim drift, posix_spawn marks dup'd stdio slots (homescoop#2369; 2026-12-04)

4.10.0-7 links the updated `shims/slicc/slicc_spawn.c`. After the `[target, source]` pairs for fds above 2, `posix_spawn` now sends one pair `[n, source]` for each stdio slot whose last file action is a dup2, so the kernel can tell `adddup2(n, n)` from an untouched close-on-exec fd (slicc-kernel#2460 reads it). The stdio array is unchanged, and older kernels skip the pairs. On #2371, npm-parity found that the build differs from the published 4.10.0-6 in `bin/sed.wasm`, so this is a packaging bump. The package's own code is unchanged. The behaviour tests are `shims/slicc/test/spawn.test.mjs`'s close-on-exec cases, which fail with the old shim.

## 4.10.0-8: a current Emscripten and libc (2026-12-23)

sed is built with Emscripten 6.0.9 and its libc, through `scripts/emscripten-6-env.sh`. The `cert` job runs `libc.mjs` on the published 4.10.0-7, which fails with `musl-qsort: FAIL bin/sed.wasm: … current qsort 0 time(s), want 1`. The spec's other rows pass there: they cover the new libc.
