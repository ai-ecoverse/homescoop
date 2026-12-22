# Negative proof (wasix-f2c)

## 3.2.1-2: EXIT, GETARG, GETENV, ERF, ERFC, ETIME and DTIME can't be called (3.2.1-3, #1876; 2026-12-22)

`node scripts/wasix-lib-cert.mjs wasix-f2c --tarball` on npm 3.2.1-2: FAIL, test/fcall.f doesn't link:

```text
wasm-ld: error: function signature mismatch: exit_
>>> defined as (i32) -> i32 in fcall.c.0.o
>>> defined as (i32) -> void in libf2c.a(exit_.o)
```

wasm-ld names the first mismatch only. With `-Wl,--whole-archive` and warnings that aren't fatal, 3.2.1-2 has seven: `exit_`, `getarg_` and `getenv_` (void, where f2c's callers declare `int`), `erf_`, `erfc_`, `etime_` and `dtime_` (double, where `f2c -R`'s callers declare `float`). 3.2.1-3 has none. A program that makes just one of these calls links on 3.2.1-2 without a word, and its module is invalid:

```text
CompileError: WebAssembly.compile(): Compiling function #1982:"MAIN__" failed: not enough arguments on the stack for drop (need 1, got 0)
CompileError: WebAssembly.compile(): Compiling function #2029:"MAIN__" failed: f32.store[1] expected type f32, found call of type f64
```

The first is `CALL EXIT(5)` (GETARG and GETENV fail the same way), the second `ERF(1.0)` (ETIME too).

## test/fio.F: its rows can fail (3.2.1-3, #1876)

READ, file I/O, COMPLEX*16 division, internal WRITE and STOP already worked in 3.2.1-2, so cert/fio.mjs passes there too. Two other proofs:

- **Broken inputs, in every run:** for root and for the added user, cert/fio.mjs feeds six wrong inputs (another number, a conjugated numerator, another text line, another record in the file, no input file, an output file that exists) and checks that exactly the rows that depend on each one fail.
- **A broken package, by hand:** 3.2.1-3's libf2c.a with a z_div that conjugates its result and an s_stop that exits 3, and `WASIX_CC` a wrapper that adds `-U__wasm32__`. cert/fio.mjs: FAIL on exactly those four rows, `#ifdef __wasm32__` (`cpp not wasm32`), `COMPLEX*16 a/b`, `COMPLEX*16 b/a` and `STOP 3` (`rc=3`).

`STOP 3` exits 0: libf2c's s_stop prints the number and calls `exit(0)`, as upstream has it. `CALL EXIT(3)` exits 3.

## Patches 0001, 0003 and 0007 did nothing (dropped in 3.2.1-3)

libf2c.a built from CLAPACK 3.2.1 with 3.2.1-2's build commands, leaving out one patch at a time (sha256):

| left out | libf2c.a |
| --- | --- |
| nothing (and npm 3.2.1-2's) | `1ff3e6fbfb74205a32a9728caae7f54fa0bdb6b31ab42849fca268083af73239` |
| 0001 | the same |
| 0003 | the same |
| 0007 | the same |
| 0001, 0003 and 0007 | the same |
| 0004, as a control | `474446c0f66a1cb7b8925c6f6321f3dedb7ad2754f36d349a44b1828c7e8b51f` |

0001 changes the Makefile rule for arith.h, which build.sh writes itself. 0003 changes SRC/Makefile, which isn't built. 0007 changes INCLUDE/f2c.h, which is neither included (libf2c has its own) nor shipped (`include/f2c.h` is hoodmane/f2c's).

## 3.2.1-1: an f2c on PATH wins over the pinned one (3.2.1-2, #1197; 2026-10-20)

`test/f2c-path.sh` on npm 3.2.1-1: FAIL, `gfortran -c failed` (bin/gfortran ran the failing fake `f2c` first on PATH). 3.2.1-2: PASS, the pinned hoodmane/f2c built by bin/build-f2c.sh translates.

## 3.2.1-1: a new build input (homescoop A6, 2026-10-18)

There's no earlier wasix-f2c. These are the cases the spec and build.sh refuse, run locally on macOS (wasixcc 0.4.7, wasix-sysroot -38, slicc-kernel 1.124.2 Node entry).

- **An empty `lib/libf2c.a`:** bin/gfortran still translates test/fprobe.f, but the link fails with undefined `do_fio do_lio e_wsfe e_wsle main pow_di s_cmp s_copy s_wsfe s_wsle`. So the probe can't pass without libf2c's I/O, string and power routines, or its `main` (which calls f2c's `MAIN__`).
- **The libf2c symbol set:** build.sh refuses an archive that lacks `s_wsle e_wsle do_lio s_cat s_copy s_cmp pow_dd pow_di z_div i_len` and `main`. It also refuses one that defines `c_abs`/`z_abs`: patch 0005 leaves those to OpenBLAS, which defines them too, so scipy can link both archives.
- **arith.h:** build.sh compares the host's arithchk output with `arith-wasm32.h`, which is arithchk run on wasm32 (emscripten 6.0.9, node). They may differ only in the host's LP64 lines (`Long`, `Intcast`, `X64_bit_pointers`, which libf2c doesn't use) and its NaN lines. The first CI build (Linux x86_64) showed why arith.h can't be generated on the host: it printed no `NANCHECK` and `QNaN1 0xfff80000` (x86's default NaN), where wasm's is `0x7ff80000`. A host-generated arith.h, as py-scipy's build-libf2c.sh made it, would give libf2c x86's NaN. The rest (`IEEE_8087`, `Arith_Kind_ASL`, `Double_Align`) must agree.
- **meson's probes without gfortran:** build.sh runs `bin/gfortran --version`, `-dumpversion` and `-E -dM -` with no `REAL_GFORTRAN` and checks the GNU Fortran 13.2.0 answer and `__GFORTRAN__`/`__wasm32__`. Before this package, packages/py-scipy/tools/gfortran sent those to a host gfortran.
