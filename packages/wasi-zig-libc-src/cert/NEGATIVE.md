# Negative proof (wasi-zig-libc-src)

**Date:** 2026-10-17 (0.16.0-16, the first release from its own recipe, #876).

**Supply chain.** 0.16.0-15 on npm was staged by `packages/wasi-zig/build-llvm.sh`
on a laptop. It has no provenance and no gitHead, and there was no recipe, so
cert-review's root rule can't verify it ("unverifiable input"). 0.16.0-16
comes from this recipe: the zig 0.16.0 source tarball by sha256, with no stage
or prebuilt path. Its root is attested once ladder-build publishes it.

**Behaviour.** The local build's `lib/` matches 0.16.0-15's byte for byte (per-file sha256).
The only difference is `package.json` (version, repository directory, homepage, `homescoop.recipe`).

**The checks are not vacuous.**
- `test/host-build.mjs` on a copy of the package with one wasi-libc source
  removed (`wasi/libc-top-half/musl/src/errno/strerror.c`) fails:
  `error: sub-compilation of wasi libc.a failed … file_hash FileNotFound`.
  `test/identity.mjs` fails on the same copy (missing files).
- In slicc-kernel, with only @ai-ecoverse/wasi-zig 0.16.0-15 installed,
  `zig cc -target wasm32-wasi -mcpu=generic+simd128` fails at once (rc 1):
  `error: wasi-libc for this target builds from its C sources, which are not installed; install them with: ipk install @ai-ecoverse/wasi-zig-libc-src`.
  With this package beside it, it builds wasi-libc from these sources: 7 min in a laptop kernel, and the program
  prints `simd128 libc 12` with preview1 imports only. That build ran past 45 min on the CI runner (two ladder-pr timeouts),
  so the cert checks the sources on the host instead.

## 0.16.0-17: pnpm add -g in the README (homescoop#2432, 2026-12-07)

A packaging-only repack of 0.16.0-16: README.md is the only new file, and `lib/` is unchanged. 0.16.0-16's README installs the package with `ipk install @ai-ecoverse/wasi-zig-libc-src`, SLICC 6's installer. `scripts/test/package-readme-claims.test.mjs` against it: **FAIL**, `wasi-zig-libc-src: README says "ipk install @ai-ecoverse/wasi-zig-libc-src": ipk is SLICC 6; SLICC 7 installs with pnpm add -g`. 0.16.0-17's README says `pnpm add -g @ai-ecoverse/wasi-zig-libc-src`, and the test passes.

## 0.17.1-1: Zig 0.17.1's sources (2026-12-23)

A build from source again, no repack. The published 0.16.0-17 against this version's `test/identity.mjs`: **FAIL**, `2399 files in zig-0.17.1.tar.xz, 2435 in the package; missing 0, extra 36, differing 12`. The 36 are C files that Zig 0.17 replaced with its own libc code, so wasi-zig 0.16.0-25 can't build its libc from this version's sources: the two packages move together.

## 0.17.1-2: only the files the libc build needs (2026-12-23)

wasi-zig 0.17.1-2 depends on this package, so it has to install quickly. The published 0.17.1-1 against this version's `test/identity.mjs`: **FAIL**, 1,575 extra files: 2,399 instead of the 824 that Zig's wasi-libc build needs.

The list is derived, not collected: `files.mjs` reads the C files and the include directories from Zig's own `src/libs/wasi_libc.zig`, so a new Zig version brings its own. Everything that four trial builds read (729 files: simd128, a reactor, threads and `-fPIC`) is on it.

## 0.17.1-2: the emulated libraries, fts and setjmp (homescoop#3022; 2026-12-23)

Coverage, not a fix: 0.17.1-2 passes. On copies of it with one file removed, `test/host-build.mjs` fails:
- without `wasi/fts/musl-fts/fts.c`: at the first build, because every wasi-libc has it;
- without `wasi/libc-top-half/musl/src/setjmp/wasm32/rt.c`: at the setjmp build, because only a CPU with `exception_handling` gets it. None of the older builds noticed.

Without `tag.s`, the setjmp program doesn't link (`undefined symbol: __c_longjmp`), with this package and with Zig's full trees alike.

## 0.17.1-3: /name and name are different files (slicc-kernel#2704, 2027-01-01)

Four files aren't Zig's any more (`scripts/zig-wasi-libc-paths.sh`); wasi-zig 0.17.1-5's NEGATIVE.md says what they do. `test/identity.mjs` makes them from Zig's tarball in the same way and compares all files. 0.17.1-2 fails it: those four differ. `test/host-build.mjs` opens a name in `/` and one in the working directory with a simd128 program; with 0.17.1-2's sources both are the working directory's.
