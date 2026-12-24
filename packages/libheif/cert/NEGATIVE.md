# Negative proof (libheif)

**Date:** 2026-10-13, slicc-kernel 1.72.0, on a local build of 1.23.6-1 (emsdk 4.0.23).
This is a new package, so it needs human cert first and is not in `scripts/ci-certified.json`.

## Empty wasm

`prove-negative.mjs` truncates `bin/heif-dec.wasm` and `bin/heif-info.wasm`
to 0 bytes. The checklist then fails at the first command:

```
browser-cert: FAIL packages/libheif/cert/checklist.mjs
Error: Error: WebAssembly.compile(): BufferSource argument is empty
prove-negative: ok — cert failed on bad libheif tarball (status 1)
```

## Patches

- `emscripten-decode.patch`: rebuilt without it, upstream's `__EMSCRIPTEN__`
  branch turns off libde265's deblocking filter and SAO. The checklist fails
  at the first pixel case, the iPhone 13 Pro Max still:

  ```
  AssertionError [ERR_ASSERTION]: iphone13.png: pixels differ from host libheif 1.23.6 beyond the 0 listed samples
  + 'a7d252574b9c5993c8b59dab6ee623f56f49a35c26e3af5a26e907269180d301'
  - 'a33d59bb9baf74704cedb6aa4b59e401a69156df1e0bae98a2bf82228f941d6d'
  ```

  Compared with Homebrew's heif-convert 1.23.6, the unpatched build gets
  3,465,569 of the 36,578,304 samples of that image wrong (by up to 13), and
  64,815 of 623,733 in rainbow-451x461.heic (by up to 5). The patched build
  gets 0 wrong in both.
- `no-embind.patch`: without it, linking heif-dec fails with
  `wasm-ld: error: ../libheif/libheif.a(heif.cc.o): undefined symbol: _embind_register_function`.

## Wrong output inside the spec

Every PNG case compares a SHA-256 over the decoded samples with host libheif's,
heif-info's stdout with the host's, and the corrupt-input cases require
libheif's own rc and message with no trap. So any wrong pixel, header line or
exit status fails.

## 1.23.6-2: the relink kit on main (homescoop#398)

`packages/libheif/build.sh` of 1.23.6-1, built from main (aea44b6f, macOS,
Emscripten 4.0.23, 2026-10-16), fails twice:

- check-slicc-cred, before packing: at -O3 emcc minifies the wasm's import
  and export names (`a.a`, `Ba`), so the credential library is invisible:

  ```
  homescoop: bin/heif-dec.wasm (an Emscripten command) lacks the slicc credential library (import slicc_cred_js, export slicc_cred_euid): slicc-kernel shows every file as 1000:1000 under users (homescoop#459)
  ```

- its staged relink kit has only `js/slicc-writev.js`, while `ldflags.txt`
  names `js/slicc-linkat.js` and `js/slicc-uname.js` too, and the credential
  library by its build-host path. `relink.sh` from that kit:

  ```
  FileNotFoundError: [Errno 2] No such file or directory: 'js/slicc-linkat.js'
  ```

  and `cert/lib/relink-check.mjs` on that kit, packed:

  ```
  Error: relink kit ldflags.txt names build-host paths: /tmp/thr_kkndz93sn6/work-heif-main/slicc-cred-d8e86774e15318f3/libslicc_cred.a (homescoop#398)
  ```

1.23.6-2 links the programs at -O2 (check-slicc-cred: 2 of 2 with
credentials) and copies every file the flags name into the kit; relink-check
then relinks heif-dec and heif-info and decodes rainbow-451x461.heic to the
host pixels.

## 1.23.6-4: attested build inputs (homescoop#864; 2026-10-17)

1.23.6-4 changes only the build inputs: wasm-zlib 1.3.1-4 (was 1.3.1-3, which has no provenance), wasm-libjpeg-turbo 3.1.2-4 (was 3.1.2-2, a laptop publish), and wasm-libpng 1.6.59-3 (was 1.6.59-1, a laptop publish). The library versions behind them, and so the THIRD-PARTY-NOTICES text, stay the same. The cert kernel moves from 1.72.0 to 1.110.1 (certified). libheif's code and patches are unchanged, so the published 1.23.6-3 passes these specs too, and the negatives above still stand.

## 1.23.6-5: write errors exit non-zero (homescoop#923; 2026-10-17)

`cert/write-errors.mjs` run against the published 1.23.6-4: `heif-convert rainbow-451x461.heic nodir/x.png` prints `could not write image`, writes nothing and exits **0**. The spec fails at its first error case. 1.23.6-5 adds `heif-dec-write-errors.patch`, and every error case exits 1 with the message. A good write still exits 0 with `Written to`. See the run recorded in the PR.

## 1.23.6-6: no DWARF, no build paths (homescoop#908; 2026-10-17)

`node scripts/check-no-debug.mjs libheif` (host-run's #908 check) fails on the published 1.23.6-5: 1 file(s) ship 544,321 bytes of DWARF.

The published 1.23.6-5 also has 16 occurrence(s) of the CI build directory `/tmp/homescoop-work` in include/libheif/heif_version.h, share/libheif/relink/libpng16.a (`__FILE__` strings and DWARF), so the bytes depend on where it was built.

1.23.6-6 is built with `-ffile-prefix-map` (the checkout as `/src`, WORK as `/build`, PREFIX as `/prefix`), and host-run strips every wasm module, archive and object with `llvm-objcopy --strip-debug`. The name section stays, and check-no-debug asserts that no other section is lost. The package code is unchanged, so its specs pass on 1.23.6-5 too; the negative is the #908 check.

`include/libheif/heif_version.h` named the build's stage directory in `LIBHEIF_PLUGIN_DIRECTORY` (plugin loading is off, so the value is never used). build.sh now writes `/usr/local/lib/libheif` there, and fails if any shipped header still names `$WORK`.

## 1.23.6-7: the cert under users enforce (homescoop#819; 2026-10-18)

1.23.6-7 changes no code or build input. The bump exists because ladder-pr rebuilds the package for the cert change, and publish refuses same-version drift (#982). Until now cert/meta.json had no `"users"`, so ladder-pr booted the kernel with its default user mode, and the published 1.23.6-6 was certified that way. cert-coverage.test.mjs's #819 allowlist names libheif for exactly that. With `"users": "enforce"` the specs run with the kernel's credentials enforced. The same specs passed under enforce in #960's cert review, on the cert kernel and on slicc-kernel 1.122.2.

## 1.23.6-8: shim drift (homescoop#1491; 2026-10-20)

1.23.6-8 links the updated `shims/slicc`: a failed posix_spawn `open()` file action returns its errno (#1302), an empty `envp` stays empty, getaddrinfo reads `/etc/hosts` first (#580), `slicc-env.js` builds the environment from the kernel's values only, and on kernels that don't answer uname(2) the node name comes from `/etc/hostname`, `HOSTNAME`, then `slicc`. On #1491, npm-parity found that the build differs from the published 1.23.6-7 in `THIRD-PARTY-NOTICES.md`, `bin/heif-dec`, `bin/heif-info`, `share/libheif/relink/js/slicc-env.js`, `share/libheif/relink/js/slicc-uname.js` and more, so this is a packaging bump. The package's own code is unchanged. `THIRD-PARTY-NOTICES.md` also gains the slicc-shims section that every wasm linking the shims now carries (homescoop#1388). The behaviour tests are `shims/slicc/test`'s spawn, resolve and uname tests.

## 1.23.7-1: recipe version (homescoop#1949)

The checklist reads the upstream version from recipe.yaml and requires it from
heif-convert, heif-dec and heif-info. The relink check requires that same version
from the rebuilt heif-info. The previously published 1.23.6-8 reports 1.23.6,
so it fails these version assertions against the 1.23.7 recipe. Before the fix,
ladder-build run 41459453509 rejected the new build's correct 1.23.7 output
because the checklist expected a literal 1.23.6.

The host reference generator and pixel comparison diagnostics still name 1.23.6:
that is the host version which generated the committed reference fixtures, not
the expected version of the package being certified.

The truncated-file assertion also distinguishes the releases: 1.23.7 defers
reading the image extent until decoding, so heif-convert reports `Could not
decode image` with an out-of-bounds extent error and exits 1, while heif-info
exits 0. Published 1.23.6-8 instead fails while reading the file and exits 1
from both tools, failing both updated assertions.

## nonroot.mjs: decoding as a user (homescoop#1170, #1846; 2026-12-22)

The row is old behaviour: the published 1.23.6-5, 1.23.6-8 and 1.23.7-1 pass
it. These runs used slicc-kernel 1.110.1's Node entry (`createNodeKernel`,
users enforce, the tarball's files written into its root as the cert page
writes them into OPFS, modes stamped with `kernel.chmod`); the `cert` job runs
the first one in the browser from `negatives` in cert/meta.json.

- The published 1.23.6-4 (and 1.23.6-1), without heif-dec-write-errors.patch:
  hana's decodes pass, then ivo's refused write into her home exits 0:

  ```
  ivo's heif-dec into hana's 0700 home must fail: rc 0 File contains 1 image
  Can't open /home/hana/ivo-heif-dec.png: Permission denied
  could not write image
  ```

- Users off (no enforcement), 1.23.7-1: ivo reads hana's file. The spec also
  requires `ctx.users` to be `enforce`.

  ```
  ivo's heif-dec can't read hana's rainbow-451x461.heic in her 0700 home: rc 0 File contains 1 image
  ```

- A broken fixture, 1.23.7-1: hana's copy of rainbow-451x461.heic replaced by
  badmdat.heic (the same boxes, damaged HEVC data), root's copy left alone:

  ```
  hana's heif-dec rainbow-451x461.heic into /home/hana/heif-dec-rainbow-451x461.png: the same pixels as root's run
  +   sha256: '6d97de9dc25785338b1b46fa479916d825d59e67346e99625fc3e43ea9e8243d',
  -   sha256: 'e2856ed8a6aa99c7a53bc08a82156535286f0a8a827f5f8e4c9a7a294534e453',
  ```

- Root's run is compared with host libheif 1.23.6 too (references.json for the
  HEIC files; for gradient-61x47.avif the hash fixtures.json records). A build without
  emscripten-decode.patch gets 64,815 samples of rainbow-451x461.heic wrong
  (above), so it fails at `root's heif-dec rainbow-451x461.heic: pixels equal
  host libheif 1.23.6's`.

## 1.23.7-3: zlib 1.4, and a current Emscripten and libc (homescoop#2810, #3011; 2026-12-23)

`cert/inputs.mjs` fails on the published 1.23.7-2 at `bin/heif-dec.wasm and its libpng have the pinned zlib`, which the `cert` job checks (`negatives` in `meta.json`): that release links zlib 1.3.1. The decoder's output does not change, so the pixel specs pass on both.

## 1.23.7-4: libjpeg-turbo 3.2.1 (2026-12-24)

`cert/jpeg.mjs` fails on the published 1.23.7-3 at `bin/heif-dec.wasm links the pinned libjpeg-turbo`, which the `cert` job checks (`negatives` in `meta.json`): that release links 3.1.2.
