# py-pillow: negative proof

## changes.mjs: 13.0.0-6 is Pillow 13.0.0 (13.1.0-1; homescoop#3506; 2027-01-02)

npm's 13.0.0-6 fails all six rows, and `negatives` in `cert/meta.json` runs it in the `cert` job: `quantize [false,true], text 255, bmp ["RGB",[1,2,3]], crop [4,6], blur "ValueError: image has wrong mode", putpixel []`.

13.1.0-1 is for the security fixes in Pillow 13.1.0. The spec tests ordinary changes of the same release instead, since a public test of the others would show how to trigger them.

## libraries.mjs: 13.0.0-5 links libjpeg-turbo 3.2.1 (13.0.0-6; 2026-12-24)

npm's 13.0.0-5 fails it: `got libjpeg_turbo 3.2.1, freetype2 2.15.0`. `negatives` in `cert/meta.json` runs it in the `cert` job.

## 13.0.0-4: FreeType 2.13.3, the ImageMath trap and the wheel tag (13.0.0-5; homescoop#2848, #2846, #2605; 2026-12-23)

npm's 13.0.0-4 on wasix-python 3.15.3-8 (slicc-kernel 1.217.0's Node entry) fails the three new specs, and `negatives` in `cert/meta.json` runs them in the `cert` job:

- `libraries.mjs`: `got libjpeg_turbo 3.1.2, freetype2 2.13.3`. That FreeType is older than the fixes of CVE-2026-23865 (2.14.2), CVE-2026-50811 and CVE-2026-95512 (2.15.0).
- `imagemath.mjs`: `INT32_MIN % -1` is 0, then `INT32_MIN / -1` ends python with rc 134, `python3: wasm trap: divide result unrepresentable` (CVE-2026-137940).
- `pip-check.mjs`: `pip check` exits 1 with `pillow 13.0.0 is not supported on this platform`.

`scripts/test/build-python-pin.test.mjs` fails on 13.0.0-4's build.sh with `py-pillow: no pin guard found in build.sh`: its `pythonRange()` check reads the series range as no floor, so a build from source stops there (homescoop#2536).

## python-range.mjs: 13.0.0-3 nests a second python under a later 3.15 patch release (13.0.0-4; homescoop#1939; 2026-11-18)

npm `@ai-ecoverse/py-pillow@13.0.0-3` takes wasix-python as the patch-line range. `npm install --package-lock-only` of its tarball beside a stand-in `@ai-ecoverse/wasix-python` 3.15.2-1 (a package.json-only tarball, `python-range.mjs`'s `fakePython`) resolves a second python from the registry: `node_modules/@ai-ecoverse/py-pillow/node_modules/@ai-ecoverse/wasix-python` 3.15.0-10. `_slicc_site` refuses a py-\* whose python isn't the one running, so on wasix-python 3.15.2-1 its import would fail. 13.0.0-4's repack, with the series range, resolves one python, at the top level, with 3.15.1-1, 3.15.2-1 and 3.15.29-1 stand-ins and with the floor and newest from npm.

## 13.0.0-2: no notices check (13.0.0-3, #726; 2026-10-20)

13.0.0-2 already ships libjpeg-turbo's and FreeType's licences, but no `cert/meta.json` `notices` block checked them. 13.0.0-3 adds the block and `cert/notices.mjs`; npm 13.0.0-2's file passes the same checker, so this is coverage, not a fix of shipped bytes.

## 12.3.0-8 fails the 12.3.0-9 cert (homescoop#588, #211 A1)

`cert/arrow.mjs` against npm's 12.3.0-8 (wasix-python 3.14.2-25, slicc-kernel 1.108.4 Node entry, 2026-10-16): FAIL with `rc=134 stderr=python3: wasm trap: function signature mismatch`. `wasm-call-signatures.mjs` on -8's `_imaging` finds `method __arrow_c_schema__ -> ExportArrowSchemaPyCapsule: 1 params, called with 2 (flags 0x1)`, and the same for `__arrow_c_array__`. 12.3.0-9 (from the sdist, with `pillow-wasm-call-signatures.patch`) passes, and the checker finds 0 mismatches in all four side modules.

## 12.3.0-7 (published) fails the 12.3.0-8 cert (homescoop#702)

`node scripts/browser-cert/python-range.mjs py-pillow --tarball ai-ecoverse-py-pillow-12.3.0-7.tgz --lock-only`
(npm's 12.3.0-7; this PR's `package/package.json` gives the floor 3.14.2-16, and
`cert/meta.json` the newest, 3.14.2-24), rc 1:

```
python-range: ok, … with @ai-ecoverse/wasix-python@3.14.2-16 resolves one python, node_modules/@ai-ecoverse/wasix-python 3.14.2-16
python-range: FAIL … with @ai-ecoverse/wasix-python@3.14.2-24:
  - a second python: node_modules/@ai-ecoverse/py-pillow/node_modules/@ai-ecoverse/wasix-python 3.14.2-16
```

12.3.0-8 (a repack of 12.3.0-7 with `">=3.14.2-16 <3.14.3"`) passes both.

In that real npm tree (`npm install @ai-ecoverse/wasix-python@3.14.2-24
@ai-ecoverse/py-pillow@12.3.0-7`, the whole tree in slicc-kernel 1.102.6's Node
entry), `cert/import.mjs` fails with `py-pillow brings no python of its own: True`,
and `cert/pillow.mjs` fails with `ModuleNotFoundError: No module named 'PIL'`:
`_slicc_site.discover()` resolves py-pillow to its nested 3.14.2-16 and skips it.
The 12.3.0-8 tree has one python and passes both specs.

## Spec non-vacuous

`cert/pillow.mjs` asserts exact results (not just that the import works), and
`cert/import.mjs` asserts where PIL was imported from and that no
nested python sits under the package.

## 13.0.0-1: the first cp315 Pillow (homescoop#761; 2026-10-18)

npm's cp314 py-pillow 12.3.0-10 declares `@ai-ecoverse/wasix-python >=3.14.2-27 <3.14.3`, so with wasix-python 3.15.0-1 at the top, npm nests a 3.14 python under it (`cert/import.mjs`: "py-pillow brings no python of its own" fails), and its four `*.cpython-314-wasm32-wasix.so` don't import into python 3.15. 13.0.0-1 passes import, pillow, arrow and ops on 3.15.0-1 (slicc-kernel 1.125.0, Node entry).
