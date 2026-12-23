# Negative proof (wasm-openjpeg)

## 2.5.4-3: fixes that no OpenJPEG release has (2026-12-23)

`test/check.mjs` reads the list of patches in the package's `package.json`. Two gates make that list true: `check-package-meta.mjs` compares it with the recipe's patch files, and `build.sh` stops if one of them doesn't apply. The published 2.5.4-2 has no such list. The cert's third `ci` command runs it with `--expect`, and it fails on this row.

The probe's encoding and decoding rows are unchanged and cover normal use of the changed code. None of the three problems is triggered on purpose.

## 2.5.4-2: headers in include/openjpeg-2.5 (homescoop#2675)

2.5.4-2 installs `openjpeg.h` and `opj_config.h` in `include/openjpeg-2.5/` only, as upstream's CMake install does, and its `libopenjp2.pc` has upstream's `includedir=${prefix}/include/openjpeg-2.5` and `Cflags: -I${includedir}`. `test/check.mjs` now checks `pkg-config --cflags libopenjp2`, the `.pc`'s `includedir` and the files under `include/`. With the headers only there, the probe's `#include <openjpeg.h>` compiles only through pkg-config's flags.

The published 2.5.4-1 has its headers at `include/` and `include/openjpeg-2.5.4/`, and Cflags `-I${pcfiledir}/../../include`. The cert's second `ci` command runs it with `--expect`, and it fails on the Cflags row:

```text
AssertionError [ERR_ASSERTION]: pkg-config --cflags libopenjp2 names include/openjpeg-2.5, upstream's header directory
+ actual - expected

  [
+   '-Iinclude'
-   '-Iinclude/openjpeg-2.5'
  ]
PASS NEGATIVE @ai-ecoverse/wasm-openjpeg@2.5.4-1 fails as expected with "pkg-config --cflags libopenjp2 names include/openjpeg-2.5": AssertionError [ERR_ASSERTION]: pkg-config --cflags libopenjp2 names include/openjpeg-2.5, upstream's header directory
```

Without `--expect`, the same run prints that `FAIL` and exits 1. With an `--expect` that names another row, it fails as `failed, but not with …`. A tarball that passes fails as `passed, so the row … proves nothing there`.

## 2.5.4-1: the first cert

**Date:** 2026-12-20, for the published 2.5.4-1, the package's first cert (homescoop#426). This is `node scripts/em-lib-cert.mjs openjpeg`, using emsdk 4.0.23 on darwin-arm64. The published 2.5.4-1 tarball passes as is; the package itself doesn't change.

### The published 2.5.3

`node scripts/em-lib-cert.mjs openjpeg --tarball @ai-ecoverse/wasm-openjpeg@2.5.3` fails on the version row:

```text
FAIL AssertionError [ERR_ASSERTION]: libopenjp2.pc Version is the recipe version

'2.5.3' !== '2.5.4'
```

Its probe prints `openjpeg 2.5.3` and `header 2.5.3`, so `test/check.mjs` fails too (`opj_version() is the recipe version`). The codec rows pass on 2.5.3: its J2K is byte for byte the same as 2.5.4's, and its JP2 differs only in the version its default COM names.

### A missing object

The 2.5.4-1 tarball with `dwt.c.o` deleted from `lib/libopenjp2.a` (`emar d`) fails the link:

```text
wasm-ld: error: …/lib/libopenjp2.a(tcd.c.o): undefined symbol: opj_dwt_encode
wasm-ld: error: …/lib/libopenjp2.a(tcd.c.o): undefined symbol: opj_dwt_decode
```

### A wrong pixel

The 2.5.4-1 tarball with `mct.c.o` replaced by one whose inverse RCT adds 1 to red (`r = v + g + 1` in `opj_mct_decode`) links, writes both files and fails the lossless round trip:

```text
FAIL J2K lossless pixels round trip
```

### The spec isn't vacuous

`test/probe.c` is compiled from the `.pc` flags alone and linked with `-Wl,--fatal-warnings`. It encodes and decodes through the library's own API and checks the pixels; see the checklist in `meta.json`. `test/check.mjs` then parses the two files the probe wrote, independently in Node.

The image is created again for each encode: `opj_start_compress` takes the image's sample buffers (upstream's API), so reusing one `opj_image_t` for a second encode reads a NULL buffer (`opj_tcd_dc_level_shift_encode`, under ASan on a native build of the same source too).
