# Negative proof (py-numpy, cp315 line)

## changes.mjs: 2.5.4-7 is numpy 2.5.4 (2.5.5-1; 2026-12-24)

npm's 2.5.4-7 fails it: `nanquantile` gives float32 when the all-NaN row comes first, and a structured dtype casts to `StringDType`. `negatives` in `cert/meta.json` runs it in the `cert` job.

`test/one-numpy.mjs` shows its own negative: the same install with contourpy 1.4.0-14, matplotlib 3.11.2-18, pandas 3.0.6-8 and scipy 1.18.1-5 gets more than one numpy.

## pip-check.mjs: 2.5.4-6 has the old wheel tag (2.5.4-7; homescoop#2605; 2026-12-23)

npm's 2.5.4-6 on wasix-python 3.15.3-9 fails it: `pip check` exits 1 with `numpy 2.5.4 is not supported on this platform`. `negatives` in `cert/meta.json` runs it in the `cert` job.

## linalg-errors.mjs, linalg-large.mjs and workflow.mjs: the #1159 rows (cert-only on 2.5.4-6; homescoop#1159, #1177; 2026-12-21)

The values these specs assert are Linux numpy 2.5.4's: PyPI's cp315 manylinux x86_64 wheel (scipy-openblas) in a python 3.15 container gives every LinAlgError message `linalg-errors.mjs` names, NaN without an exception from `qr`, the `workflow.mjs` values as a non-root user, and `addmmodule.c` with sha256 `fcb12884…af65` from `SOURCE_DATE_EPOCH=0 f2py x.f90 -m addm`. The aarch64 wheel gives the same for every asserted row. 2.5.4-6 passes all three specs on wasix-python 3.15.3-6 (slicc-kernel 1.205.12, `--users enforce`).

- `cert/linalg-errors.mjs` on npm 2.3.2-11 (cp314, before numpy-wasm-linalg-errors.patch; wasix-python 3.14.2-29, slicc-kernel 1.205.12, `--users enforce`): FAIL `rc=1`, `lstsq` of the NaN matrix raises `ValueError: On entry to DLASCL parameter number 4 had an illegal value` from its OpenBLAS 0.3.28 LAPACK instead of `LinAlgError('SVD did not converge in Linear Least Squares')`. The cert review in homescoop#1159 recorded 2.3.2-11 returning NaN for `svd` of a NaN matrix, `matrix_power(S, -1)` and `tensorsolve` of a singular operand.
- `cert/workflow.mjs` on npm 2.5.4-3 (wasix-python 3.15.3-6, slicc-kernel 1.205.12, `--users enforce`): FAIL, 10 of 26 rows: `f2py x.f90 -m addm exits 0: 127`, no `addmmodule.c` or `addm-f2pywrappers.f` in `~`, `numpy-config --pkgconfigdir exits 0: 127`, so no `numpy.pc` (`f2py: command not found`, `numpy-config: command not found`). Its file, memmap, RandomState and residual rows pass.
- cert-review's probe passed the 120x120 `linalg-large.mjs` rows on 2.5.4-3, and no older cp315 version is known to lack them or `workflow.mjs`'s file, memmap, RandomState and residual rows.

`cert/meta.json` `negatives` runs both in the PR's `cert` job: 2.3.2-11's `linalg-errors.mjs` (on wasix-python 3.14.2-29) and 2.5.4-3's `workflow.mjs`, each with the failure above. No cp315 version fails `linalg-errors.mjs`: 2.5.4-2, with its own OpenBLAS 0.3.28, passed it there, so the DLASCL `ValueError` belongs to 2.3.2-11's cp314 build.

## no-tests.mjs and py-vs-sdist.mjs: 2.5.4-5 ships numpy's test suites (2.5.4-6; homescoop#2556; 2026-12-17)

npm `@ai-ecoverse/py-numpy@2.5.4-5` has 1,320 files, and 727 of them sit under 13 `tests` directories (`numpy/tests`, `numpy/_core/tests`, `numpy/f2py/tests`, `numpy/typing/tests` and nine more). Its RECORD lists 493 of them.

- `test/py-vs-sdist.mjs --tarball ai-ecoverse-py-numpy-2.5.4-5.tgz`: FAIL `727 files under a tests directory ship (homescoop#2556)`, starting with `lib/python3.15/site-packages/numpy/_core/tests/__pycache__/_locales.cpython-315.pyc`.
- `cert/no-tests.mjs`: its walk and RECORD check, run with the host's python3 over the unpacked 2.5.4-5 tarball (numpy's import stubbed out), report 13 tests directories, 727 files under them and 493 RECORD rows under `tests/`, so it fails on the first assertion. The same tarball with its `tests` directories deleted after the fact fails too: RECORD then names 493 files that aren't there. That is why `build.sh` prunes before it writes RECORD.

2.5.4-6 drops them in `build.sh`, and the same tarball with the `tests` directories deleted passes `py-vs-sdist.mjs`: 593 files, none under `tests`, the sdist's 239 `.py` files under `tests/` skipped.

## python-range.mjs: 2.5.4-4 nests a second python under a later 3.15 patch release (2.5.4-5; homescoop#1939; 2026-11-18)

npm `@ai-ecoverse/py-numpy@2.5.4-4` takes wasix-python as the patch-line range. `npm install --package-lock-only` of its tarball beside a stand-in `@ai-ecoverse/wasix-python` 3.15.2-1 (a package.json-only tarball, `python-range.mjs`'s `fakePython`) resolves a second python from the registry: `node_modules/@ai-ecoverse/py-numpy/node_modules/@ai-ecoverse/wasix-python` 3.15.0-10. `_slicc_site` refuses a py-\* whose python isn't the one running, so on wasix-python 3.15.2-1 its import would fail. 2.5.4-5's repack, with the series range, resolves one python, at the top level, with 3.15.1-1, 3.15.2-1 and 3.15.29-1 stand-ins and with the floor and newest from npm.

## 2.5.4-3: numpy-config and f2py are not on PATH (2.5.4-4; #1405; 2026-10-21)

`cert/commands.mjs` on npm 2.5.4-3 (wasix-python 3.15.0-3, slicc-kernel 1.142.0, `--users enforce`, Node entry): FAIL `numpy-config --version: rc=127 stdout= stderr=numpy-config: command not found`. 2.5.4-3 has no `slicc.commands` and no `bin/`. The same tarball with 2.5.4-4's `package.json` and the `bin/` launchers `build.sh` now writes passes: `numpy-config --version` 2.5.4, `--cflags -I/node_modules/@ai-ecoverse/py-numpy/lib/python3.15/site-packages/numpy/_core/include`, `f2py -v` 2.5.4.

## 2.5.4-2: five entry points trap, a stale config record (2.5.4-3; #1083, #1088; 2026-10-20)

On npm 2.5.4-2 (wasix-python 3.15.0-3, slicc-kernel 1.125.0, Node entry):
- `cert/signatures.mjs`: FAIL `scalar_input: rc=134 python3: wasm trap: function signature mismatch` (each of the seven cases traps the same way, among them the public `copy.copy(np.float64(1.5))` and `a.dtype = np.int64`; `wasm-call-signatures.mjs` lists them in the build log).
- `cert/numpy.mjs`: FAIL on `config_prefix_map` (`show_config()` records `-ffile-prefix-map=.=.`).
2.5.4-3 passes both.

## 2.5.4-1: the first cp315 numpy (homescoop#761; 2026-10-18)

`cert/import.mjs` with wasix-python 3.15.0-1 and npm's cp314 py-numpy 2.3.2-12 instead of this tarball (slicc-kernel 1.125.0, Node entry): FAIL, `py-numpy brings no python of its own`. 2.3.2-12 declares `@ai-ecoverse/wasix-python >=3.14.2-27 <3.14.3`, so npm nests a second, 3.14 python under it. Its 19 side modules are `*.cpython-314-wasm32-wasix.so`, which python 3.15 (EXT_SUFFIX `.cpython-315-wasm32-wasix.so`) doesn't import. 2.5.4-1 passes import, numpy, patches and linalg-errors on 3.15.0-1.
