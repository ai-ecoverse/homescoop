# py-scipy: negative proof

## quiet.mjs: 1.18.1-5 prints LAPACK's debug lines (1.18.1-6; 2026-12-24)

npm's 1.18.1-5 solves `linalg.lstsq` of float32 data correctly but fails: `scipy.linalg.lstsq prints nothing; got ["start of SGELSD", ...]`. `negatives` in `cert/meta.json` runs it in the `cert` job.

## numpy-range.mjs: 1.18.1-5 refuses numpy 2.5.5 (1.18.1-6; 2026-12-24)

npm's 1.18.1-5 takes numpy `>=2.5.4-1 <2.5.5` and fails it: `refuses numpy 2.5.5-1, 2.5.29-1`. `negatives` in `cert/meta.json` runs it in the `cert` job.

## pip-check.mjs: 1.18.1-4 has the old wheel tag (1.18.1-5; homescoop#2605; 2026-12-23)

npm's 1.18.1-4 on wasix-python 3.15.3-9 fails it: `pip check` exits 1 with `scipy 1.18.1 is not supported on this platform`. `negatives` in `cert/meta.json` runs it in the `cert` job.

`scripts/test/build-python-pin.test.mjs` fails on 1.18.1-4's build.sh: its python check refuses the series range the package declares, so a build from source stops there (homescoop#2536).

## python-range.mjs: 1.18.1-3 nests a second python under a later 3.15 patch release (1.18.1-4; homescoop#1939; 2026-11-18)

npm `@ai-ecoverse/py-scipy@1.18.1-3` takes wasix-python as the patch-line range. `npm install --package-lock-only` of its tarball beside a stand-in `@ai-ecoverse/wasix-python` 3.15.2-1 (a package.json-only tarball, `python-range.mjs`'s `fakePython`) resolves a second python from the registry: `node_modules/@ai-ecoverse/py-numpy/node_modules/@ai-ecoverse/wasix-python` 3.15.0-10, `node_modules/@ai-ecoverse/py-scipy/node_modules/@ai-ecoverse/wasix-python` 3.15.0-10. `_slicc_site` refuses a py-\* whose python isn't the one running, so on wasix-python 3.15.2-1 its import would fail. 1.18.1-4's repack, with the series range, resolves one python, at the top level, with 3.15.1-1, 3.15.2-1 and 3.15.29-1 stand-ins and with the floor and newest from npm.

## importlib.metadata (homescoop#731; 2026-10-19)

npm's py-scipy 1.18.0-12, the repack of a local build that shipped no dist-info, on wasix-python 3.14.2-28 and slicc-kernel 1.125.0: `import scipy; importlib.metadata.version('scipy')` gives `1.18.0`, then `importlib.metadata.PackageNotFoundError: No package metadata was found for scipy` (rc 1). The CI-built 1.18.1 ships `scipy-1.18.1.dist-info`. `cert/import.mjs` now checks the metadata version (`pyImport`'s `dist`) and passes on both lines.

## 1.18.1-2: the first cp315 scipy (homescoop#761; 2026-10-19)

npm's cp314 py-scipy (`latest`) declares `@ai-ecoverse/wasix-python` in the 3.14.2 line and a cp314 py-numpy, so with wasix-python 3.15.0-1 at the top, npm nests a 3.14 python and numpy under it, and its `*.cpython-314-wasm32-wasix.so` don't import into python 3.15. 1.18.1-2 passes import, scipy, lapack, uarray and notices on 3.15.0-1 with py-numpy 2.5.4-1 (slicc-kernel 1.125.0).

## 1.18.0-12 (published) fails the 1.18.1-1 cert (homescoop#589, #211 A6; 2026-10-19)

`cert/uarray.mjs` against npm's py-scipy 1.18.0-12 (wasix-python 3.14.2-28, py-numpy 2.3.2-12, slicc-kernel 1.125.0, Node entry):

```
FAIL cert/uarray.mjs rc=134 stderr=python3: wasm trap: function signature mismatch
```

uarray's `_Function` getters and `_pickle` methods are defined with one parameter. CPython calls them with two. 1.18.1-1 passes (0010-uarray-call-signatures.patch), and `wasm-call-signatures.mjs` finds 0 mismatches in all 95 side modules (1.18.0-12: 5, in `_uarray`). `cert/lapack.mjs` passes on both. 1.18.1-1 links OpenBLAS statically instead of shipping `libscipy_openblas.so`.


## 1.18.0-11 (published) fails the 1.18.0-12 cert (homescoop#702)

`node scripts/browser-cert/python-range.mjs py-scipy --tarball ai-ecoverse-py-scipy-1.18.0-11.tgz --lock-only`
(npm's 1.18.0-11, which pins wasix-python 3.14.2-16 and py-numpy 2.3.2-9 exactly; this
PR's `package/package.json` gives the floor 3.14.2-16, and `cert/meta.json` the
newest, 3.14.2-24), rc 1:

```
python-range: FAIL … with @ai-ecoverse/wasix-python@3.14.2-24:
  - a second python: node_modules/@ai-ecoverse/py-numpy/node_modules/@ai-ecoverse/wasix-python 3.14.2-16
  - a second python: node_modules/@ai-ecoverse/py-scipy/node_modules/@ai-ecoverse/wasix-python 3.14.2-16
```

In that real npm tree (`npm install @ai-ecoverse/wasix-python@3.14.2-24
@ai-ecoverse/py-scipy@1.18.0-11`, the whole tree in slicc-kernel 1.102.6's Node entry),
`cert/import.mjs` fails with `py-scipy brings no python of its own: True`, and
`cert/scipy.mjs` fails with `ModuleNotFoundError: No module named 'numpy'`:
`_slicc_site.discover()` resolves py-scipy and py-numpy 2.3.2-9 to their nested
3.14.2-16 and skips both.

1.18.0-12 (a repack of 1.18.0-11 with `">=3.14.2-16 <3.14.3"` and py-numpy 2.3.2-10)
passes the lockfile check on both pythons, and both specs on 3.14.2-24 and
3.14.2-16.

## Spec non-vacuous

`cert/scipy.mjs` asserts exact results, not just that the import works.
`cert/import.mjs` asserts where scipy was imported from, and that no nested
python sits under the package.
