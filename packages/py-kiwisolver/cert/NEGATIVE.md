# py-kiwisolver: negative proof

## pip-check.mjs: 1.5.1-13 has the old wheel tag (1.5.1-14; homescoop#2605; 2026-12-23)

npm's 1.5.1-13 on wasix-python 3.15.3-9 fails it: `pip check` exits 1 with `kiwisolver 1.5.1 is not supported on this platform`. `negatives` in `cert/meta.json` runs it in the `cert` job.

`scripts/test/build-python-pin.test.mjs` fails on 1.5.1-13's build.sh: its python check refuses the series range the package declares, so a build from source stops there (homescoop#2536).

## errors.mjs: a side module that catches nothing ends python at its first throw (homescoop#821, #1203; 2026-12-21)

Before errors.mjs, no spec made the solver throw. The fixture is npm's `@ai-ecoverse/py-kiwisolver@1.5.1-13` tarball (sha256 3f181306…c4575), with its `_cext.cpython-315-wasm32-wasix.so` run through binaryen 132's `wasm-opt -g --detect-features --strip-eh`. That removes the side module's 351 legacy `try` blocks, its 233 `rethrow`s and its `env.__cpp_exception` tag import. kiwi's `throw`s still reach `__cxa_throw` in python.wasm, but nothing in the side module catches them. The fixture stands in for a rebuild whose side module no longer catches what python.wasm's libc++abi throws.

`node scripts/browser-cert/run.mjs --package py-kiwisolver --tarball <fixture> --users enforce`, on slicc-kernel 1.195.29 with wasix-python 3.15.3-6 (this PR's cert/meta.json):

- **catch clauses stripped:** `cert/errors.mjs` fails at the first `UnsatisfiableConstraint`:

  ```
  browser-cert: FAIL packages/py-kiwisolver/cert/errors.mjs
  AssertionError [ERR_ASSERTION]: rc=70 stderr=[object WebAssembly.Exception]
  ```

  `import.mjs`, `notices.mjs` and `solver.mjs` still pass, which is the gap #821 describes.
- **control, the same module through `wasm-opt -g --detect-features` with no pass:** all four specs pass.
- **npm's 1.5.1-13 as published:** all four pass, and again on the floor python 3.15.0-1 (`python-range.mjs`).

The expected values come from native CPython 3.15.3 (python-build-standalone 20261215) with the kiwisolver 1.5.1 cp315 macOS arm64 wheel. CPython 3.14.2 with the cp314 wheel prints the same output.

With the old cert kernel, 1.125.0, and the new needsInstall, wasix-python 3.15.3-6, `node scripts/cert-kernel-floor.mjs` fails: `kernel @ai-ecoverse/slicc-kernel@1.125.0 is below @ai-ecoverse/wasix-python@3.15.3-6's engines.slicc-kernel >=1.195.29`.

## python-range.mjs: 1.5.1-12 nests a second python under a later 3.15 patch release (1.5.1-13; homescoop#1939; 2026-11-18)

npm `@ai-ecoverse/py-kiwisolver@1.5.1-12` takes wasix-python as the patch-line range. `npm install --package-lock-only` of its tarball beside a stand-in `@ai-ecoverse/wasix-python` 3.15.2-1 (a package.json-only tarball, `python-range.mjs`'s `fakePython`) resolves a second python from the registry: `node_modules/@ai-ecoverse/py-kiwisolver/node_modules/@ai-ecoverse/wasix-python` 3.15.0-10. `_slicc_site` refuses a py-\* whose python isn't the one running, so on wasix-python 3.15.2-1 its import would fail. 1.5.1-13's repack, with the series range, resolves one python, at the top level, with 3.15.1-1, 3.15.2-1 and 3.15.29-1 stand-ins and with the floor and newest from npm.

## 1.5.1-10: the first cp315 kiwisolver (homescoop#761; 2026-10-18)

npm's cp314 py-kiwisolver 1.5.1-9 declares `@ai-ecoverse/wasix-python >=3.14.2-27 <3.14.3`, so with wasix-python 3.15.0-1 at the top, npm nests a 3.14 python under it (`cert/import.mjs`: "brings no python of its own" fails), and its `_cext.cpython-314-wasm32-wasix.so` doesn't import into python 3.15. 1.5.1-10 passes import and solver on 3.15.0-1 (slicc-kernel 1.125.0).

## 1.5.1-7 (published) fails the 1.5.1-8 cert (homescoop#702)

`node scripts/browser-cert/python-range.mjs py-kiwisolver --tarball ai-ecoverse-py-kiwisolver-1.5.1-7.tgz --lock-only`
(npm's 1.5.1-7; this PR's `package/package.json` gives the floor 3.14.2-16, and
`cert/meta.json` the newest, 3.14.2-24), rc 1:

```
python-range: ok, … with @ai-ecoverse/wasix-python@3.14.2-16 resolves one python, node_modules/@ai-ecoverse/wasix-python 3.14.2-16
python-range: FAIL … with @ai-ecoverse/wasix-python@3.14.2-24:
  - a second python: node_modules/@ai-ecoverse/py-kiwisolver/node_modules/@ai-ecoverse/wasix-python 3.14.2-16
```

1.5.1-8 (a repack of 1.5.1-7 with `">=3.14.2-16 <3.14.3"`) passes both.

In that real npm tree (`npm install @ai-ecoverse/wasix-python@3.14.2-24
@ai-ecoverse/py-kiwisolver@1.5.1-7`, the whole tree in slicc-kernel 1.102.6's Node
entry), `cert/import.mjs` fails with `py-kiwisolver brings no python of its own: True`,
and `cert/solver.mjs` fails with `ModuleNotFoundError: No module named 'kiwisolver'`:
`_slicc_site.discover()` resolves py-kiwisolver to its nested 3.14.2-16 and skips it.
The 1.5.1-8 tree has one python and passes both specs.

## 1.5.1-6 (published) fails the 1.5.1-7 cert

`@ai-ecoverse/py-kiwisolver@1.5.1-6` (npm), with the rest of the published
-16 wave (wasix-python 3.14.2-16, py-matplotlib 3.11.2-7, py-numpy 2.3.2-9,
…), slicc-kernel 1.100.4's Node entry, 2026-10-16:

- `cert/solver.mjs` fails at its first strength getter:

  ```
  rc=134 stderr=python3: wasm trap: function signature mismatch
  ```

- `cert/matplotlib.mjs`: the same trap, rc 134, from the constrained layout's
  first `kiwisolver.strength` access.
- `test/wasm-call-signatures.mjs` on its `_cext.cpython-314-wasm32-wasix.so`:
  `27 method defs, 4 getset defs, 21 signature mismatches`, e.g.
  `method value -> …Variable_valueEPNS_8VariableE: 1 params, called with 2 (flags 0x4)`
  and `getter strong -> …strength_strongEPNS_8strengthE: 1 params, called with 2`.

The same tree built without `kiwisolver-wasm-call-signatures.patch` (this
recipe's `build.sh` flags, the patch skipped) traps the same way on 13 of 14
no-argument calls (`hasConstraint`, a `METH_O` method, works); with the patch
all 14, both specs and the checker pass.

## Spec non-vacuous

`solver.mjs` asserts exact solved values for a system that mixes required,
strong and weak constraints with an edit variable, and calls each formerly
trapping method once with a checked result. `matplotlib.mjs` compares the
constrained layout's axes positions against the default layout, so a layout
engine that silently did nothing would fail.
