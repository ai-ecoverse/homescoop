# Negative proof (poppler)

**Date:** 2026-10-09
New package, so it needs human cert first and is not in `scripts/ci-certified.json`.

## Empty wasm

With `bin/poppler-multicall.wasm` truncated to 0 bytes, the checklist fails at
the first command (slicc-kernel 1.23.0, Node entry):

```
CompileError: WebAssembly.compile(): BufferSource argument is empty
```

## Patches

- `fontsdir-env.patch`: the cert runs the same render with
  `POPPLER_FONTSDIR=/nonexistent`, which is what an unpatched build sees
  (the generic font configuration has no font directory at all). It prints
  `No display font for 'Helvetica'` and draws less ink. The checklist
  requires that state *not* to occur with the package's own environment.
- `multicall.patch`: the first version of the dispatcher read the -1 that
  `pdfunite` returns on error as "unknown util" and printed the multi-call
  usage, rc 99. The last error case caught it, and it is now asserted.
  The pdftocairo hint (26.10.0-2): the published 26.10.0-1, which runs
  pdftocairo as plain pdftoppm, fails the `-svg` case, because pdftoppm's
  usage comes first instead of the hint.
- `object-array-rvalue.patch`: without it, `poppler/Annot.cc` and others fail
  to compile under emsdk 4.0.23 (`invalid application of 'sizeof' to an
  incomplete type 'Array'`).

## 26.10.0-4: attested build inputs (homescoop#864; 2026-10-17)

26.10.0-4 changes only the build inputs:
- wasm-zlib 1.3.1-4, was the unattested 1.3.1-2;
- wasm-libjpeg-turbo 3.1.2-4, was 3.1.2-3;
- wasm-libpng 1.6.59-3, was 1.6.59-2, which links zlib 1.3.1-2;
- wasm-lcms2 2.19.1-3, was 2.19.1-2, which links zlib 1.3.1-2.

FreeType 2.13.3-3 and OpenJPEG 2.5.3-1 were already attested latests. The upstream versions behind every input are the same, so the THIRD-PARTY-NOTICES text is unchanged. The cert kernel moves from 1.23.0 to 1.110.1 (certified), and the pins move to bash 5.3.0-19 and coreutils 9.12.0-9.

The poppler code is unchanged, so the published 26.10.0-3 passes `checklist.mjs` too, and the negatives above still stand. This build passes `checklist.mjs` and glue by path on 1.110.1 under users enforce: darwin-arm64, through slicc-heavy.

## 26.10.0-5: the inherited-ignore and flock shims (homescoop#973, #947; 2026-10-17)

26.10.0-5 links the updated `shims/slicc` (#960). A `constructor(101)` in `slicc_signals.c` seeds `SIG_IGN` for each signal the kernel's `sliccKernel.sigInherited()` reports; on a kernel without the hook it changes nothing. A strong `flock()` in `slicc_libc_gaps.c` goes through the `env.__syscall_flock` import, which answers 0 without the kernel half (slicc-kernel#967 and #968). The built wasm now imports `env.slicc_sig_inherited_js`, and `env.__syscall_flock` where the program calls `flock`. The published 26.10.0-4 imports neither, so on a hooked kernel it can't see an inherited ignore, and its `flock` never conflicts. The program code is unchanged, and the specs pass on 26.10.0-4 as well. The build also gets #908's prefix maps and DWARF strip.

## 26.10.0-6: POPPLER_DATADIR without the build host's emsdk path (homescoop#1000, #819; 2026-10-18)

The new `datadir.mjs` fails on the published 26.10.0-5:

```text
AssertionError: poppler-multicall.wasm names a build path: /home/runner/.cache/emsdk/0.4.0-44002254/install/emscripten/cache/sysroot/share/popple (homescoop#1000)
```

That string is POPPLER_DATADIR (CMAKE_INSTALL_FULL_DATADIR/poppler). emcmake had set CMAKE_INSTALL_PREFIX to the CI host's emsdk sysroot. 26.10.0-6 configures with `-DCMAKE_INSTALL_PREFIX=/usr/local`, so the datadir is `/usr/local/share/poppler`. build.sh fails if the wasm names any home, work or emsdk-cache path. Two local builds in different work dirs gave byte-identical tarballs, so the recipe opts into `reproducible: true`. The cert now runs with `"users": "enforce"` (#819), and checklist, inputs and datadir all pass under it.

## 26.10.0-7: shim drift (homescoop#1491; 2026-10-20)

26.10.0-7 links the updated `shims/slicc`: a failed posix_spawn `open()` file action returns its errno (#1302), an empty `envp` stays empty, getaddrinfo reads `/etc/hosts` first (#580), `slicc-env.js` builds the environment from the kernel's values only, and on kernels that don't answer uname(2) the node name comes from `/etc/hostname`, `HOSTNAME`, then `slicc`. On #1491, npm-parity found that the build differs from the published 26.10.0-6 in `THIRD-PARTY-NOTICES.md` and `bin/poppler-multicall`, so this is a packaging bump. The package's own code is unchanged. `THIRD-PARTY-NOTICES.md` also gains the slicc-shims section that every wasm linking the shims now carries (homescoop#1388). The behaviour tests are `shims/slicc/test`'s spawn, resolve and uname tests.

## OpenJPEG 2.5.4 (homescoop#1957)

26.10.0-7 does not report the linked OpenJPEG version with pdftoppm -v. The new assertion requires OpenJPEG version 2.5.4, obtained from opj_version(), and rejects that published version.

The recipe pin moves to wasm-openjpeg@2.5.4-1 and the package is rebuilt, so the static link includes the opj_jp2_read_header error check from OpenJPEG 2.5.4.

Checked locally against the previous registry tarball: running its unmodified Emscripten glue under Node produced the output above, and the new cert assertion rejected that captured output. The assertion also accepts output with the required version. CI builds and certifies the replacement package.

## 26.10.0-9: Poppler version first (homescoop#1962)

The published `@ai-ecoverse/wasm-poppler@26.10.0-8` registry tarball was
extracted and its unmodified Emscripten glue run under Node with
`thisProgram` set to each utility and `callMain(['-v'])`. Both commands
returned 0, but their stderr started with:

```text
OpenJPEG version 2.5.4
pdftoppm version 26.10.0
```

```text
OpenJPEG version 2.5.4
pdfinfo version 26.10.0
```

The new exact first-line assertions reject both captured outputs. Running
`checklist.mjs` with the captured published stderr also fails at
`pdftoppm reports Poppler on the first stderr line`. Moving the OpenJPEG
line after the utility output passes both version checks, including the
existing runtime OpenJPEG 2.5.4 assertion for each command.

The dispatcher now calls the utility before printing `opj_version()`.
The upstream 26.10.0 version paths return to the dispatcher, preserving the
utility's status and its version/copyright output order. CI builds and
certifies the replacement package.

## 26.11.0-1: version from recipe.yaml (homescoop#2056; 2026-11-13)

Renovate bumped poppler/poppler to 26.11.0 (#2056). The build and refresh
landed; cert failed first because `cert/checklist.mjs` still asserted
`pdftoppm version 26.10.0` on the first stderr line.

- **No version in the spec:** `checklist.mjs` reads poppler's version from
  recipe.yaml (`cert/lib/version.mjs`) for `pdftoppm -v` and `pdfinfo -v`,
  so a Renovate bump needs no cert edit (as sqlite3 did in homescoop#1791,
  wasi-uv in #1918, cmake in #1981 and rsync in #2028).
  `scripts/test/poppler-cert-version.test.mjs` fails on 26.10.0-9's
  `checklist.mjs`, which pins `version 26.10.0`. In the same test a wrong
  expected version (26.10.0, 26.11.00, 26.11.0.0, 27.11.0) fails the check,
  and so does a near miss (`pdftoppm version 26.11.00` for 26.11.0). The
  first-stderr-line assertion from #1963 stays; OpenJPEG 2.5.4 still follows
  the utility output.
- **NEGATIVE:** the published 26.10.0-9 fails the new row at
  `pdftoppm reports Poppler on the first stderr line, recipe.yaml's version:
  pdftoppm version 26.10.0\nOpenJPEG version 2.5.4\nCopyright…` (and the
  same for `pdfinfo`). The rest of `checklist.mjs` is unchanged.

## 26.12.0-2: OpenJPEG with the fixes no release has (2026-12-23)

`cert/inputs.mjs` now puts a small lossless JPEG 2000 image into a PDF and
checks its colours through `pdfimages` and `pdftoppm`. That works on 26.12.0-1
too. The row after it reads which wasm-openjpeg `THIRD-PARTY-NOTICES.md` names,
and 26.12.0-1, which links 2.5.4-1, fails there. The cert job runs the spec on
the published 26.12.0-1 (`negatives` in `meta.json`). The problems themselves
are not triggered.

## 26.12.0-3: FreeType 2.15.0, libjpeg-turbo 3.2.1, Little CMS 2.20; a current Emscripten and libc (2026-12-24)

The `cert` job runs `cert/libraries.mjs` on the published 26.12.0-2, which fails with `links FreeType 2.15 or later: 2.13`. FreeType 2.15.0 fixes CVE-2026-95512. The problem itself is not triggered.

poppler is built with Emscripten 6.0.9 and its libc, through `scripts/emscripten-6-env.sh`. The six libraries come from npm, built with 4.0.23.

## 26.12.0-4: five fixes that upstream doesn't have yet (2026-12-24)

The `cert` job runs two new specs on the published 26.12.0-3 (`negatives` in `meta.json`):

- **`cert/pdftohtml.mjs`** (CVE-2026-131843, CVE-2026-158800, CVE-2026-158801) fails with `simple: & < > and quotes in a value come out escaped`: the link target and the date are written as they are in the PDF. The rows for a plain document pass on both.
- **`cert/attachments.mjs`** (CVE-2026-131842) fails at its last row: `pdfdetach` follows a link in the folder and overwrites the file outside that it points to. The rows before it pass on both.

`cert/cmyk.mjs` (CVE-2026-131846) passes on 26.12.0-3 as well. It shows that `-overprint` and `-jpegcmyk` draw what native poppler draws; the problem itself is not triggered. The colours in it are those of native poppler 26.12.0 and 26.08.0, which agree.
