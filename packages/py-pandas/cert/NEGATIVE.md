# Negative proof (py-pandas, cp315 line)

## numpy-range.mjs: 3.0.6-8 refuses numpy 2.5.5 (3.0.6-9; 2026-12-24)

npm's 3.0.6-8 takes numpy `>=2.5.4-1 <2.5.5` and fails it: `refuses numpy 2.5.5-1, 2.5.29-1`. `negatives` in `cert/meta.json` runs it in the `cert` job.

## pip-check.mjs: 3.0.6-7 has the old wheel tag (3.0.6-8; homescoop#2605; 2026-12-23)

npm's 3.0.6-7 on wasix-python 3.15.3-9 fails it: `pip check` exits 1 with `pandas 3.0.6 is not supported on this platform`. `negatives` in `cert/meta.json` runs it in the `cert` job.

## deps.mjs: 3.0.6-6 refuses every newer time zone release (3.0.6-7; homescoop#2848)

npm's 3.0.6-6 takes py-tzdata as `>=2026.4.0-5 <2026.4.1`. Beside py-tzdata 2026.6.0-1, `cert/deps.mjs` fails on it (`negatives` in `cert/meta.json`, run by the `cert` job): `@ai-ecoverse/py-pandas@3.0.6-6 takes @ai-ecoverse/py-tzdata >=2026.4.0-5 <2026.4.1, not the installed 2026.6.0-1`. npm would install 2026.4.0-5 for it, with Cuba and Manitoba an hour off from November 2026.

`scripts/test/tzdata-series.test.mjs` with 3.0.6-6's range in `package/package.json`: FAIL, `py-pandas takes py-tzdata >=2026.4.0-5 <2026.4.1, which leaves out this checkout's 2026.6.0-1`.

## py-vs-sdist.mjs: 3.0.6-5 ships pandas/tests (3.0.6-6; homescoop#2556; 2026-12-17)

`node packages/py-pandas/test/py-vs-sdist.mjs --tarball` npm's `@ai-ecoverse/py-pandas@3.0.6-5` fails: `AssertionError [ERR_ASSERTION]: 2244 tarball paths under a tests/ directory, e.g. package/lib/python3.15/site-packages/pandas/tests/__init__.py, package/lib/python3.15/site-packages/pandas/tests/api/__init__.py, package/lib/python3.15/site-packages/pandas/tests/apply/__init__.py`. Those are 2,244 of its 2,946 files (1,122 `.py` and their `.pyc`). The same tarball with `pandas/tests` deleted but 3.0.6-5's RECORD kept fails too (`RECORD rows that aren't the shipped file: pandas/tests/__init__.py …`), so the prune has to come before RECORD is written. With RECORD rewritten after the prune, as build.sh now does, it passes: 299 pandas `.py` files, the sdist's 1,122 under `tests/` not shipped, RECORD lists the 398 files.

`scripts/test/build-python-pin.test.mjs` on main's build.sh: FAIL, `py-pandas: no pin guard found in build.sh`. Its check took `pythonRange()` of the wasix-python dependency, which is `''` for the series range 3.0.6-5 declares, so a full build stops with `homescoop py-pandas: headers from wasix-python 3.15.0-1, but the package's range floor is ''`.

## python-range.mjs: 3.0.6-4 nests a second python under a later 3.15 patch release (3.0.6-5; homescoop#1939; 2026-11-18)

npm `@ai-ecoverse/py-pandas@3.0.6-4` takes wasix-python as the patch-line range. `npm install --package-lock-only` of its tarball beside a stand-in `@ai-ecoverse/wasix-python` 3.15.2-1 (a package.json-only tarball, `python-range.mjs`'s `fakePython`) resolves a second python from the registry: `node_modules/@ai-ecoverse/py-numpy/node_modules/@ai-ecoverse/wasix-python` 3.15.0-10, `node_modules/@ai-ecoverse/py-pandas/node_modules/@ai-ecoverse/wasix-python` 3.15.0-10. `_slicc_site` refuses a py-\* whose python isn't the one running, so on wasix-python 3.15.2-1 its import would fail. 3.0.6-5's repack, with the series range, resolves one python, at the top level, with 3.15.1-1, 3.15.2-1 and 3.15.29-1 stand-ins and with the floor and newest from npm.

## cert-only on 3.0.6-4: a needsInstall peer left out of needs (#1190; 2026-10-22)

`scripts/test/cert-needs.test.mjs` fails a py-* meta.json that installs a package without mounting it: with `@ai-ecoverse/py-six` taken out of `needs` here, it fails with `packages/py-pandas/cert/meta.json: @ai-ecoverse/py-six is in needsInstall but not in needs`, and its fixture of py-pandas3.15 3.0.6-1's meta as cert-review saw it on #1188 is flagged the same way (there `cert/import.mjs` failed with `ModuleNotFoundError: No module named 'six'`). The current meta passes. The new pandas.mjs rows (#1192) and cert/users.mjs (#1333) are coverage: npm 3.0.6-4 passes them, so no version change.

## 3.0.6-3: the notices preamble names pandas 2.3.2 (3.0.6-4, #1191; 2026-10-20)

`cert/notices-preamble.mjs` on npm 3.0.6-3: FAIL, `preamble names pandas 3.0.6's LICENSES/` (it says "pandas 2.3.2's LICENSES/"). 3.0.6-4 passes.

## 3.0.6-1: the first cp315 pandas (homescoop#761; 2026-10-18)

npm's cp314 py-pandas 2.3.2-12 declares `@ai-ecoverse/wasix-python >=3.14.2-27 <3.14.3` and `@ai-ecoverse/py-numpy >=2.3.2-11 <2.3.3`, so with wasix-python 3.15.0-1 at the top, npm nests a 3.14 python and a cp314 numpy under it. Its 44 `*.cpython-314-wasm32-wasix.so` don't import into python 3.15 (EXT_SUFFIX `.cpython-315-wasm32-wasix.so`). 3.0.6-1 passes `cert/import.mjs` (45 side modules) and `cert/pandas.mjs` on 3.15.0-1 with py-numpy 2.5.4-1 (slicc-kernel 1.125.0, Node entry). `pandas.mjs` now expects pandas 3's `str` dtype for text columns (2.x: `object`).
