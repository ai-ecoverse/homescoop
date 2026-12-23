# Negative proof (wasm-libtiff)

**Date:** 2026-10-17, for 4.7.2-3, the package's first cert (homescoop#426). This is `node scripts/em-lib-cert.mjs libtiff`, using emsdk 4.0.23 on darwin-arm64.

4.7.2-3 is a CI rebuild of the same pinned source. Its only change is the build input, now wasm-zlib 1.3.1-4 (it was the unattested 1.3.1-2, homescoop#864). libjpeg-turbo moves from 3.1.2-3 to the latest, 3.1.2-4; both have provenance. The library code doesn't change, so the published 4.7.2-2 passes the spec too, and the negative is a planted defect.

## A broken .pc

The build's tarball, with `lib/pkgconfig/libtiff-4.pc` changed so that its `Requires: zlib libjpeg` is emptied, fails the cert. A consumer that builds from the `.pc` alone can't build:

```text
fatal error: 'zlib.h' file not found
```

## The spec isn't vacuous

`test/probe.c` is compiled from the `.pc` flags alone and linked with `-Wl,--fatal-warnings`. It runs real work through the library and checks the results; see the checklist in `meta.json`. `test/check.mjs` then reads the file the probe wrote, independently in Node, and checks it.

## 4.7.2-4: no DWARF, no build paths (homescoop#908; 2026-10-17)

`node scripts/check-no-debug.mjs libtiff` (host-run's #908 check) fails on the published 4.7.2-3: 1 file(s) ship 1,088,664 bytes of DWARF.

The published 4.7.2-3 also has 38 occurrence(s) of the CI build directory `/tmp/homescoop-work` in lib/libtiff.a (`__FILE__` strings and DWARF), so the bytes depend on where it was built.

4.7.2-4 is built with `-ffile-prefix-map` (the checkout as `/src`, WORK as `/build`, PREFIX as `/prefix`), and host-run strips every wasm module, archive and object with `llvm-objcopy --strip-debug`. The name section stays, and check-no-debug asserts that no other section is lost. The package code is unchanged, so its specs pass on 4.7.2-3 too; the negative is the #908 check.

## Rebuilt and compared (homescoop#1847, homescoop#808; 2026-12-21)

homescoop#2766 took libtiff off `scripts/reproducible-pending.json`, and `scripts/test/reproducible-optin.test.mjs` names it among the recipes that must stay off that list. So ladder-build's `rebuild` job builds libtiff a second time from another checkout path, WORK and user, and the `reproducible` job fails unless both tarballs are byte-identical. The recipe and the build don't change.

On this PR both builds gave `package.tgz` sha256 `6d0cbc1c31ebe8e973a288b8a7227494c40beb91431a4759a302d7e245fdb574`, and `npm-parity: PASS same @ai-ecoverse/wasm-libtiff@4.7.2-4`: CI's build is the published 4.7.2-4, which is certified as is.

The negative is the `reproducible` job itself: it fails as soon as the two builds' tarballs differ, and with libtiff back on the pending list, `reproducible-optin.test.mjs` fails with `libtiff is still in scripts/reproducible-pending.json`.

## 4.7.2-5: zlib 1.4 (homescoop#2810; 2026-12-23)

The library is compiled with wasm-zlib 1.4.0-1's headers. The `cert` job also runs the cert on the published 4.7.2-4, which must fail with `libtiff is built with the pinned zlib`: its archive names zlib 1.3.1. The rows that write and read the four TIFF pages pass on both.
