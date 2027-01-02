# Negative proof (wasi-blood)

## 0.0.28-1 (2026-12-30)

Run on slicc-kernel 1.232.1's Node entry, users `enforce`, with the package
built from this recipe. All three specs and `test/global-install.mjs` pass.

- **Empty `bin/blood.wasm`:** `cert/checklist.mjs` and `cert/users.mjs` FAIL
  (rc 126).
- **An earlier build of this package, before its first release:**
  `cert/checklist.mjs` FAILS at `blood --version` (rc 134, `wasm trap:
  unreachable`). `src/ir-fixup.mjs` had left one declaration with the wrong
  return type, and LLVM turns a call through such a declaration into a trap
  without a word. `ir-fixup.mjs` now counts that declaration, and `build.sh`
  stops when an object has such a trap.
- **In the specs:** `cert/checklist.mjs` wants exact output from programs that
  blood compiled. A wrong assertion must fail `blood test` and be named, and
  a type error must fail `blood check`. `cert/users.mjs` wants a refusal, and
  no output file, where a user may not read the source or write the target.

## 0.0.30-1 (2027-01-01)

Blood 0.0.29 and 0.0.30 fix 16 advisories that cover 0.0.28: GHSA-jrgg-cg7q-72fw,
GHSA-rc92-4mg4-7277, GHSA-q6xh-4cr9-gqgc, GHSA-44pw-pmqq-h9f9, GHSA-rfwf-qxc5-m37h,
GHSA-mq3g-3x9j-x2rh, GHSA-g8fj-h9pw-wf75, GHSA-g7fm-gc7q-44g5, GHSA-6cm7-gxgr-vvg9,
GHSA-6gpg-65jr-9r2f, GHSA-fh5c-w35h-j4m2, GHSA-mqvp-pjv7-rg64, GHSA-q227-638j-wvfx,
GHSA-7gx4-v2c3-hjjc, GHSA-v33x-2cfc-g365 and GHSA-hh62-5ghf-rc9x.

- **NEGATIVE:** the published 0.0.28-1 fails `cert/checklist.mjs`: its
  `blood check` accepts a function that overwrites a value while a view still
  uses it.
- **The release's checksums** have a second source each: GitHub's signed record
  of the release and upstream's Homebrew tap name the same ones for the
  compilers of both build machines.
- **The build downloads nothing more** than before. The compiler compiles itself
  to the same LLVM IR without network access.

## 0.0.30-2 (2027-01-02, homescoop#3488)

**NEGATIVE,** the published 0.0.30-1:

- **`cert/guide.mjs`** fails at `blood guide list` (rc 2, `no installed guide
  directory found`).
- **`cert/packages.mjs`** fails in all eight rows. `blood pkg add`, `lock` and
  `remove` end with `POSIX worker directory required`, and `blood rewrite --to`
  with `no bundled migrations directory found`. With the migrations in place, it
  changed the source of a project with a `toolchain` pin and then stopped at the
  same refusal, before it raised the pin.

**By hand, on slicc-kernel 1.232.11 in Node:**

- **A package from GitHub:** `blood pkg add csv`, with wasm-git, fetched it, and
  the program that uses it ran.
- **The lock:** while another program held it for three more seconds,
  `blood pkg add` waited as long. Otherwise it takes 0.1 s.
- **The rename that keeps an existing file** (`blood_host_renameatx` in
  `src/posix.c`) makes an empty file first. Blood uses it only inside folders
  that it fills before it gives them their final name. A build that killed itself
  between the two steps was stopped at 9 of the 183 renames of one
  `blood pkg add csv`. Each time the next run worked, and the cache was complete.
  While one `blood` waited there, a second one fetched and built the same package.
- **A damaged package in the cache,** with an emptied file or as an empty folder:
  Blood compares the content with `package.lock` and refuses to build it
  (`package hash mismatch`).
