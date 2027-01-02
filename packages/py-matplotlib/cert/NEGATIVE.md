# py-matplotlib: negative proof

## deps.mjs: 3.11.2-19 refuses Pillow 13.1.0 (3.11.2-20; homescoop#3506; 2027-01-02)

npm's 3.11.2-19 takes py-pillow `>=13.0.0-5 <13.0.1`, so npm installs Pillow 13.0.0 for it, without the security fixes in 13.1.0. Beside 13.1.0-1, `cert/deps.mjs` fails on it and names the range (`negatives` in `cert/meta.json`, run by the `cert` job).

## numpy-range.mjs: 3.11.2-18 refuses numpy 2.5.5 (3.11.2-19; 2026-12-24)

npm's 3.11.2-18 takes numpy `>=2.5.4-1 <2.5.5` and fails it: `refuses numpy 2.5.5-1, 2.5.29-1`. `negatives` in `cert/meta.json` runs it in the `cert` job.

## libraries.mjs and pip-check.mjs: 3.11.2-17 has FreeType 2.14.3 and the old wheel tag (3.11.2-18; homescoop#2848, #2605; 2026-12-23)

npm's 3.11.2-17 fails both new specs, and `negatives` in `cert/meta.json` runs them in the `cert` job:

- `libraries.mjs`: `got 2.14.3 local`. CVE-2026-50811 and CVE-2026-95512 are fixed in FreeType 2.15.0.
- `pip-check.mjs`: `pip check` says `matplotlib 3.11.2 is not supported on this platform`.

## deps.mjs: 3.11.2-16 refuses the new fontTools, packaging and pyparsing (3.11.2-17; homescoop#2848)

npm's 3.11.2-16 takes py-fonttools `>=4.66.1-10 <4.66.2`, py-packaging `>=26.3.0-10 <26.3.1` and py-pyparsing `>=3.3.3-10 <3.3.4`. Beside 4.69.1-1, 26.4.0-1 and 3.3.4-1, `cert/deps.mjs` fails on it and names all three (`negatives` in `cert/meta.json`, run by the `cert` job). npm would install the old three for it, fontTools without the fix for GHSA-868m-5w35-h9cq among them.

## py-vs-sdist.mjs and no-tests.mjs: 3.11.2-15 ships the test suites (3.11.2-16; homescoop#2556; 2026-12-17)

npm `@ai-ecoverse/py-matplotlib@3.11.2-15` has 914 files, 35,351,947 bytes unpacked (`tar tzvf`). 237 of them, 6,154,721 bytes, are under `matplotlib/tests/` (205), `mpl_toolkits/axisartist/tests/` (16), `mpl_toolkits/mplot3d/tests/` (10) and `mpl_toolkits/axes_grid1/tests/` (6); 112 of those are `__pycache__` `.pyc` files.

- `node packages/py-matplotlib/test/py-vs-sdist.mjs --tarball ai-ecoverse-py-matplotlib-3.11.2-15.tgz`: FAIL, `237 tarball entries under a tests/ directory, e.g. package/lib/python3.15/site-packages/matplotlib/tests/README …`.
- The same tarball with its `tests` directories taken out but its RECORD kept: FAIL, `127 RECORD rows under a tests/ directory, e.g. matplotlib/tests/README …`. That is what a build that prunes after writing RECORD would give.
- With the directories and their RECORD rows taken out: PASS, `180 matplotlib/mpl_toolkits/pylab .py files; 179 equal matplotlib-3.11.2.tar.gz's lib/ …; 115 sdist .py files under tests/ left out`. With `matplotlib/pyplot.py` also taken out: FAIL, `sdist .py files not shipped: matplotlib/pyplot.py`.
- `cert/no-tests.mjs`: its Python, run on the host's CPython 3.14 with PyPI's matplotlib 3.11.2 wheel (HOME and MPLCONFIGDIR in a scratch directory), finds all four suites with importlib, their four `tests` directories, and 218 RECORD rows under `tests/`, so every one of those assertions fails. With the directories and their RECORD rows taken out, it passes: no suite, no directory, 675 RECORD rows that all exist, and `compare_images` returns None. 3.11.2-15's tarball has the same four directories, so in the kernel it fails the same way.
- `scripts/test/build-python-pin.test.mjs` on 3.11.2-15's build.sh: FAIL, `py-matplotlib: no pin guard found in build.sh`. That build.sh's `pythonRange()` check, run with its own package.json and wasix-python 3.15.0-1, exits 1 with `homescoop py-matplotlib: headers from wasix-python 3.15.0-1, but the package's range floor is ''`, so a full build from it stops there.

## python-range.mjs: 3.11.2-14 nests a second python under a later 3.15 patch release (3.11.2-15; homescoop#1939; 2026-11-18)

npm `@ai-ecoverse/py-matplotlib@3.11.2-14` takes wasix-python as the patch-line range. `npm install --package-lock-only` of its tarball beside a stand-in `@ai-ecoverse/wasix-python` 3.15.2-1 (a package.json-only tarball, `python-range.mjs`'s `fakePython`) resolves a second python from the registry: `node_modules/@ai-ecoverse/py-contourpy/node_modules/@ai-ecoverse/wasix-python` 3.15.0-10, `node_modules/@ai-ecoverse/py-cycler/node_modules/@ai-ecoverse/wasix-python` 3.15.0-10, `node_modules/@ai-ecoverse/py-fonttools/node_modules/@ai-ecoverse/wasix-python` 3.15.0-10, `node_modules/@ai-ecoverse/py-kiwisolver/node_modules/@ai-ecoverse/wasix-python` 3.15.0-10, `node_modules/@ai-ecoverse/py-matplotlib/node_modules/@ai-ecoverse/wasix-python` 3.15.0-10, `node_modules/@ai-ecoverse/py-numpy/node_modules/@ai-ecoverse/wasix-python` 3.15.0-10, `node_modules/@ai-ecoverse/py-packaging/node_modules/@ai-ecoverse/wasix-python` 3.15.0-10, `node_modules/@ai-ecoverse/py-pillow/node_modules/@ai-ecoverse/wasix-python` 3.15.0-10, `node_modules/@ai-ecoverse/py-pyparsing/node_modules/@ai-ecoverse/wasix-python` 3.15.0-10. `_slicc_site` refuses a py-\* whose python isn't the one running, so on wasix-python 3.15.2-1 its import would fail. 3.11.2-15's repack, with the series range, resolves one python, at the top level, with 3.15.1-1, 3.15.2-1 and 3.15.29-1 stand-ins and with the floor and newest from npm.

## cert only on 3.11.2-14: render.mjs (#1263) and the sidemods needs check (#1261; 2026-10-22)

No -N: the published 3.11.2-14 passes `cert/render.mjs` (slicc-kernel 1.144.1, `--users enforce`). #1261's missing py-pytz was fixed in #1259 before it merged (`needs` and `needsInstall` list `@ai-ecoverse/py-pytz`, now `@2026.4.0-5`, npm `latest`), so only the check is new.

- `scripts/test/cert-needs.test.mjs` with py-pytz taken out of `cert/meta.json` (what #1261 saw): FAIL, `packages/py-matplotlib/cert/meta.json: needs py-pytz`, `… needsInstall py-pytz`. The test also runs that case itself on a copy of the meta.
- `cert/render.mjs` on 3.11.2-14 tarballs with one part taken out, each FAIL (rc 1):
  - without `_qhull.cpython-315-wasm32-wasix.so`: `ImportError: cannot import name '_qhull' from 'matplotlib'`;
  - without `backends/backend_ps.py`: `ModuleNotFoundError: No module named 'matplotlib.backends.backend_ps'`;
  - without the `cm*.ttf` and `DejaVuSans*.ttf` fonts: `ValueError: Failed to find font DejaVu Sans…`.
- `prove-negative.mjs` doesn't apply: py-matplotlib has no commands and no `bin/*.wasm`, only side modules.
- `cert/discovery.mjs` takes wasix-python's #1153 bounds (#1652): discovery's start cost is measured against its own cost without the cache in the same run, not against `PYTHONPATH` x 1.1. The old bound failed #1672's ladder-pr twice with nothing wrong: on/PYTHONPATH 1726/894 ms, and warm discover() 278.8 ms of a 708 ms start on a slowed runner. On 3.11.2-14 at a load average of 128 it passes: `a start pays 48 ms for discovery (0.23 of its cost without the cache), 206 ms without its cache`. With the cert's wasix-python 3.15.0-3 `_slicc_site._cache_path` patched to `return None` (no cache, so every start rescans; .pyc removed), it fails with `warm discover() 80.2 ms is more than half a cold scan (74.4 ms): the cache does not hit`, and the start cost is 0.86 of the cacheless cost, so the 0.5 bound fails as well.

## 3.11.2-13: the default backend is auto-resolved (3.11.2-14, #1115; 2026-10-20)

`cert/backend.mjs` on npm 3.11.2-13: FAIL, `None False agg` (matplotlibrc has only the inert `##backend: Agg`, so the backend is auto-resolved to lowercase `agg`). 3.11.2-9 and 3.11.2-14 give `Agg True Agg`.

## 3.11.2-11: the first cp315 matplotlib (homescoop#761; 2026-10-19)

npm's cp314 py-matplotlib 3.11.2-10 (`latest`) declares `@ai-ecoverse/wasix-python >=3.14.2-27 <3.14.3` and cp314 py-* ranges, so with wasix-python 3.15.0-1 at the top, npm nests a 3.14 python and the cp314 stack under it. `discovery.mjs`'s re-pin check ("brings a python of its own") fails, and its 8 `*.cpython-314-wasm32-wasix.so` don't import into python 3.15. 3.11.2-11 passes discovery, sidemods, constrained and notices on the published cp315 set (slicc-kernel 1.125.0).

## 3.11.2-9: negative 3.11.2-8 (homescoop#702)

`node scripts/browser-cert/python-range.mjs py-matplotlib --tarball ai-ecoverse-py-matplotlib-3.11.2-8.tgz --lock-only`
(npm's 3.11.2-8, which pins wasix-python 3.14.2-16 and the -16 wave's py-* exactly), rc 1:

```
python-range: ok, … with @ai-ecoverse/wasix-python@3.14.2-16 resolves one python, node_modules/@ai-ecoverse/wasix-python 3.14.2-16
python-range: FAIL … with @ai-ecoverse/wasix-python@3.14.2-24:
  - a second python: node_modules/@ai-ecoverse/py-contourpy/node_modules/@ai-ecoverse/wasix-python 3.14.2-16
  - a second python: node_modules/@ai-ecoverse/py-cycler/node_modules/@ai-ecoverse/wasix-python 3.14.2-16
  - a second python: node_modules/@ai-ecoverse/py-fonttools/node_modules/@ai-ecoverse/wasix-python 3.14.2-16
  - a second python: node_modules/@ai-ecoverse/py-kiwisolver/node_modules/@ai-ecoverse/wasix-python 3.14.2-16
  - a second python: node_modules/@ai-ecoverse/py-matplotlib/node_modules/@ai-ecoverse/wasix-python 3.14.2-16
  - a second python: node_modules/@ai-ecoverse/py-numpy/node_modules/@ai-ecoverse/wasix-python 3.14.2-16
  - a second python: node_modules/@ai-ecoverse/py-packaging/node_modules/@ai-ecoverse/wasix-python 3.14.2-16
  - a second python: node_modules/@ai-ecoverse/py-pillow/node_modules/@ai-ecoverse/wasix-python 3.14.2-16
  - a second python: node_modules/@ai-ecoverse/py-pyparsing/node_modules/@ai-ecoverse/wasix-python 3.14.2-16
```

That is nine extra pythons. 3.11.2-9 resolves one python on both pythons.
With the rest of this cert's harness (wasix-python 3.14.2-24 and the
published range wave), 3.11.2-8 also fails `cert/sidemods.mjs` (and
`cert/discovery.mjs`), at `lib/repinned.mjs`: `every py-* takes
wasix-python 3.14.2-24 and brings none of its own`, because py-matplotlib
3.11.2-8 takes 3.14.2-16. On slicc-kernel 1.102.6's Node entry, 3.11.2-9
passes `constrained.mjs`, `sidemods.mjs` and `discovery.mjs` there.

## 3.11.2-8: negative 3.11.2-7 (homescoop#197)

The published `@ai-ecoverse/py-matplotlib@3.11.2-7` installed from npm (`npm i @ai-ecoverse/py-matplotlib@3.11.2-7`) brings its exact pins, among them py-kiwisolver 1.5.1-6 and wasix-python 3.14.2-16. On slicc-kernel 1.100.4's Node entry, 2026-10-16, `constrained.mjs` (py-kiwisolver's `cert/matplotlib.mjs`) fails:

```
rc=134 stderr=python3: wasm trap: function signature mismatch
```

The same tree with py-kiwisolver 1.5.1-7 (the published tarball of #556), which is what 3.11.2-8 pins, passes: `ConstrainedLayoutEngine`, a PNG, and the left column at x0 0.137 against the default layout's 0.125.

## 3.11.2-10: built from the PyPI sdist (homescoop#211 A5, #743; 2026-10-18)

- **Supply chain:** npm -9 is a repack of a local build (no provenance on its root), and it ships no THIRD-PARTY-NOTICES.md. Its README says FreeType is left unresolved for `@ai-ecoverse/wasm-freetype`, but the side modules actually link it in (#743).
- **`test/py-vs-sdist.mjs --tarball <npm 3.11.2-9>`:** FAIL. It lacks 3 `.py` files that the sdist's own meson install puts in place: `tests/data/tinypages/{conf,range4,range6}.py`.
- **Dependencies:** -9 pins py-numpy 2.3.2-10, py-contourpy 1.4.0-7, py-kiwisolver 1.5.1-8 and py-pillow 12.3.0-8 exactly, so with the -34-wave releases on top npm nests a second copy of each.
