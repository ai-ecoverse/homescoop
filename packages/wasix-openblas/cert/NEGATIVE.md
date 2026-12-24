# Negative proof (wasix-openblas)

## obquiet.mjs: 0.3.34-1 prints LAPACK's debug lines (0.3.34-2; 2026-12-24)

The published 0.3.34-1 (`node scripts/wasix-lib-cert.mjs wasix-openblas --tarball <0.3.34-1>`, slicc-kernel 1.221.0's Node entry, macOS): `cert/obblock.mjs` and `cert/probe.mjs` pass, `cert/obquiet.mjs` fails with `sgelsd_, cgelsd_ and xerbla_array_ print nothing; got ["start of SGELSD", ...]`. All 40 solves are right there too: only the output is wrong. `openblas-no-debug-prints.patch` removes the 19 prints in `sgelsd.c` and the one in `xerbla_array.c`.

## 0.3.28-1: a new build input (homescoop A6, 2026-10-18)

There's no earlier wasix-openblas. These are the cases the spec and build.sh refuse, run locally on macOS (wasixcc 0.4.7, wasix-sysroot -38, slicc-kernel 1.124.2 Node entry).

- **The bare-metal libc stubs** (the first local build, before wasm-abi.py dropped them on `__wasi__`): `-DOS_EMBEDDED` makes OpenBLAS's `driver/others/memory.c` define `puts`, `printf`, `getenv` and `atoi` stubs. obprobe's link failed with `wasm-ld: error: duplicate symbol: puts` (and `printf`, `getenv`), defined in `libc.a(puts.o)` and `libopenblas.a(memory.o)`. In a side module that doesn't link libc (numpy's), those stubs instead *replace* libc's, so `printf` and `getenv` silently do nothing there. build.sh now fails if the archive defines any of them.
- **A strong `xerbla_` / `xerbla_array_`:** OpenBLAS makes `xerbla_` a weak alias only on ELF, and the second local build had both strong (`T xerbla_`, `T xerbla_array_`). Linked `--whole-archive` beside numpy's `python_xerbla` or scipy's `xerbla_array_` (wasix_stubs.c), that's a duplicate symbol. build.sh now fails unless both are `W`. obprobe defines its own `xerbla_`, and an illegal `dgemm_` TRANSA reaches it (`xerbla_ DGEMM  1`).
- **An empty `lib/libopenblas.a`:** obprobe doesn't link (undefined `dgemm_`, `cblas_dgemm`, `dgesv_`, …), so cert/probe.mjs can't pass on an archive without BLAS and LAPACK.

## 0.3.34-1: the Renovate bump (#1173, 2026-10-19)

- **0.3.32's ARCH_WASM split:** the 0.3.28 wasm-abi.py looked for common.h's `#ifdef __EMSCRIPTEN__` empty `YIELDING`, which 0.3.32 moved into an `ARCH_WASM` block, and stopped with `YIELDING emscripten block not found` (host-build on #1173). Without the empty `YIELDING`, wasi takes ARCH_RISCV64's `nop` asm, which wasm can't assemble. wasm-abi.py now defines it ahead of the RISCV64 block and still fails when neither layout is there.
- **0.3.34's xerbla_ handler:** `driver/others/xerbla.c` now dispatches to an `openblas_set_xerbla` handler with a name length, so the old weak-`xerbla_` edit had no match (`no '#else…' to make weak`). wasm-abi.py now makes 0.3.34's `#else` `xerbla_` two-argument and weak (length = strlen); the probe's `xerbla_ DGEMM  1` and build.sh's `W xerbla_` check pass locally (macOS, wasixcc 0.4.7, wasix-sysroot -38, slicc-kernel 1.124.2).
- **0.3.34's own lapack/laed3 (cert-review fail on 28c185a0):** `lapack/laed3/laed3_{single,parallel}.c` replace netlib's `?laed3_` and declare `LAED4`/`LACPY`/`LASET` `void`, while the f2c'd netlib objects in the same archive define `?laed4_`/`?lacpy_`/`?laset_` returning `int`. A plain `-lopenblas` link of a `dsyevd_` caller warns and traps `unreachable` (n > 25), and py-numpy's `--whole-archive --fatal-warnings` link fails. Locally: obprobe (now with `dsyevd_` jobz=V, n=64) **doesn't link** against that tarball (`wasm-ld: error: function signature mismatch: dlacpy_`, `dlaset_`, …), and a `--whole-archive` link shows the six mismatches (`d/s` × `laed4_ lacpy_ laset_`). wasm-abi.py now turns file-scope `void UPPER(...);` prototypes in `lapack/**/*.c` into `int` (2 files), build.sh fails unless the whole archive links `--whole-archive --fatal-warnings`, and the rebuilt tarball passes the probe (eigenvalues and `A v - w v` within 1e-12).
- **The version line:** cert/probe.mjs now takes the expected `openblas_get_config()` version from package.json's `homescoop.upstream`, so an archive built from another OpenBLAS than the package says fails it.

## #1165: blocked GEMM and LAPACK results (cert only, 2026-12-19)

cert/obblock.c adds 44 rows to the cert, and the published 0.3.34-1 tarball (sha256 `eeeaa693…6e14e`) is certified as is: all 44 rows pass on the cert kernel (slicc-kernel 1.132.1 Node entry; macOS, wasixcc 0.4.7, wasix-sysroot -38) in about 0.45 s. The older 0.3.28-1 passes too. To show that each row can fail, obblock was relinked against that same tarball with scratch wrappers (`-Wl,--wrap=<symbol>` and a wrapper object, which are not committed). The wrappers replace OpenBLAS's internal kernels, where numpy and scipy reach them, or corrupt what an entry point returns.

**A wrong kernel.** wasm-ld's `--wrap` also redirects the archive's own calls, so the driver's calls into its kernels reach the wrapper:

- **`dgemm_kernel` drops the odd last row** (the `bm & 1` remainder of the 2x2 kernel isn't written back). 18 rows fail: all eight `dgemm_` rows, `cblas_dgemm`, `dgesdd_ S` and `A`, `dsyevd_ V`, `dgetrf_`, both `dgetri_` rows, `dgesv_`, and both dense `dpotrf_` rows. The old cert/probe.mjs passes, because its 2x3 by 3x2 product has no odd edge.
- **`dgemm_kernel` drops the odd last column** (`bn & 1`). The same 18 rows fail, and probe.mjs passes.
- **`dgemm_kernel` overwrites C instead of adding to it.** That is only visible once K is split into GEMM_Q panels, or when beta isn't 0. 20 rows fail: the 18 above except `dgemm_ NN 97x97x97 beta=0` (a single panel added to a zeroed C), plus `dgetrf_ singular` (info=47) and both tridiagonal `dpotrf_` rows. probe.mjs also fails here, on `dsyevd_ n=64`.
- **`dgemm_beta` multiplies C by 0 instead of zeroing it when beta=0.** `dgemm_ NN 97x97x97 beta=0` (C starts as NaN, as in numpy's `np.empty` output) fails with err=inf, and so do the six `dpotrf_` rows. probe.mjs passes, because its C starts at 0.
- **`sgemm_kernel` drops the odd last row.** 3 rows fail: both `sgemm_` rows and `ssyevd_`.
- **`zgemm_kernel_n`, `_l`, `_r` and `_b` drop the odd last row.** 9 rows fail: all six `zgemm_` rows, `zgesv_`, and `zpotrf_ L` and `U`.

**A corrupted result.** Each entry point the probe calls was wrapped in turn, passing workspace queries through untouched. Each wrapper fails exactly that routine's rows (or, for `dgetrf_`, the `dgetri_` rows built on it as well):

- **GEMM and dot products, one ulp** (`nextafter` on the last element of C, or on the imaginary part of the dot product): `dgemm_` fails its 8 rows, `sgemm_` 2, `zgemm_` 6, `cblas_dgemm` 1 and `cblas_zdotc_sub` 2.
- **Values, by a relative 1e-10** (3e-5 for `ssyevd_`), on the singular value s[0], the largest eigenvalue, U(n,n) of `dgetrf_`, X(1,1) of `dgetri_`, L(1,1) of `dpotrf_`/`zpotrf_`, or +1e-9 on the first `dgesv_`/`zgesv_` solution. Every value-checked row fails: `dgesdd_` 3, `dgesvd_` 2, `dsyevd_` 2, `ssyevd_` 1, `zheevd_` 1, `dgetrf_` 3, `dgetri_` 2, `dgesv_` 1, `dpotrf_` 4, `zpotrf_` 2, `zgesv_` 1.
- **Vectors, by 1e-10** (3e-5 for `ssyevd_`), on one entry of U, V' or the eigenvectors: `dgesdd_ S` and `A`, both `dgesvd_` rows, `dsyevd_ V`, `ssyevd_` and `zheevd_` fail.
- **info, success and failure swapped**: every row of every LAPACK routine that checks info fails. That includes `dgetrf_ singular` (info=201 becomes 0) and the four not-positive-definite `dpotrf_`/`zpotrf_` rows (201 and 71 become 0).
- **The other triangle written** (`dpotrf_` sets one entry of the unreferenced triangle to 0): both tridiagonal `dpotrf_` rows fail with `other-triangle=written`.

Every one of the 44 rows fails in at least one of these runs. cert/obblock.mjs also fails if a row is missing, renamed or out of order, or if the final `obblock ok 44 rows, 0 bad` line or exit status 0 is missing.

## #2646: obprobe links the whole archive (cert only, 2026-12-19)

obprobe's cert/meta.json `ldflags` put `-Wl,--whole-archive <pkg>/lib/libopenblas.a -Wl,--no-whole-archive` ahead of pkg-config's flags, so every object in the archive has to resolve under `-Wl,--fatal-warnings`, as py-numpy links it. The published 0.3.34-1 tarball (sha256 `eeeaa693…6e14e`) is certified as is: obprobe links, and cert/probe.mjs and cert/obblock.mjs pass on the cert kernel (slicc-kernel 1.132.1 Node entry; macOS, wasixcc 0.4.7, wasix-sysroot -38). The linked obprobe has no `env` function imports, so nothing is left for a dynamic loader to fill in.

- **What a plain link checks.** With pkg-config's `-lopenblas` only, wasm-ld takes 158 of the archive's 3,708 objects (`-Wl,-Map`), and obprobe exports 2,132 symbols. With the whole archive it takes 3,686 (the other 22 have no sections) and exports 5,674. `zheevd_`, `zgemm_`, `sgemm_`, `dgesdd_`, `ssyevd_`, `zpotrf_` and `cblas_zdotc_sub` are missing from the plain link, and so are `slaed3_`, `slaed4_`, `slacpy_` and `slaset_`, the single-precision half of #1173's void/int mismatches: a plain link of obprobe never checked those (obblock's `ssyevd_` pulls them into obblock).
- **A stray object.** One extra object was added to scratch copies of that archive (`llvm-ar q`, not committed). The previous harness and meta.json still pass both, because nothing obprobe or obblock calls pulls the object in. With obprobe's `ldflags`, the link fails:
  - `homescoop_stray_()` calls an undefined `homescoop_missing_()`: `wasm-ld: error: …/libopenblas.a(stray-undef.o): undefined symbol: homescoop_missing_`.
  - `homescoop_stray_()` calls `dlacpy_` through a `void` prototype: `wasm-ld: error: function signature mismatch: dlacpy_`, with `-> void` in `stray-sig.o` and `-> i32` in `dlacpy.o`.
- **Bad values.** scripts/wasix-lib-cert.mjs checks every probe's `ldflags` before it installs the toolchain. `-Wl,--no-fatal-warnings` in obprobe's list stops the run with `cert/meta.json probe obprobe: ldflags -Wl,--no-fatal-warnings would let a bad link pass: a warning, an unresolved symbol or a duplicate`. scripts/test/wasix-lib-cert.test.mjs covers the rest.
