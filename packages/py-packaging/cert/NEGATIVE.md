# py-packaging: negative proof

## packaging.mjs: 26.3.0-11 takes a no-break space inside a requirement's URL (26.4.0-1; homescoop#2848)

`Requirement("x @ https://example.test/a\u00a0b")` on npm's 26.3.0-11 gives the URL with the no-break space in it (`negatives` in `cert/meta.json`, run by the `cert` job). 26.4.0-1 raises `InvalidRequirement`. PyPI's 26.3 and 26.4 wheels do the same on CPython 3.14.

## python-range.mjs: 26.3.0-10 nests a second python under a later 3.15 patch release (26.3.0-11; homescoop#1939; 2026-11-18)

npm `@ai-ecoverse/py-packaging@26.3.0-10` takes wasix-python as the patch-line range. `npm install --package-lock-only` of its tarball beside a stand-in `@ai-ecoverse/wasix-python` 3.15.2-1 (a package.json-only tarball, `python-range.mjs`'s `fakePython`) resolves a second python from the registry: `node_modules/@ai-ecoverse/py-packaging/node_modules/@ai-ecoverse/wasix-python` 3.15.0-10. `_slicc_site` refuses a py-\* whose python isn't the one running, so on wasix-python 3.15.2-1 its import would fail. 26.3.0-11's repack, with the series range, resolves one python, at the top level, with 3.15.1-1, 3.15.2-1 and 3.15.29-1 stand-ins and with the floor and newest from npm.

## The first cp315 release (homescoop#761; 2026-10-18)

npm's cp314 py-packaging (`latest`) declares `@ai-ecoverse/wasix-python >=3.14.2-16 <3.14.3`, so with wasix-python 3.15.0-1 at the top, npm nests a second, 3.14 python under it (python-range.mjs --lock-only fails, as for the 3.14.2-16 exact pin below). Its .pyc files are `cpython-314`, which 3.15 doesn't use. The cp315 tarball resolves one python and passes every spec on 3.15.0-1 (slicc-kernel 1.125.0); cert/record.mjs checks its `cpython-315` .pyc.

## 26.3.0-8: a CI-built root (cert lane, 2026-10-16)

26.3.0-7 and the releases before it repack bytes whose root traces to gitHead f22dcbc2, whose tree has no py-packaging recipe. Nothing can rebuild or attest them. 26.3.0-8 is built in ladder-pr from PyPI's pinned wheel by `scripts/stage-pure-wheel.sh`, so its npm provenance covers the build. It behaves the same as 26.3.0-7: the import and real-use specs pass on both. `record.mjs` is the new check: the files are the wheel's, the `.pyc` match their sources, and its built-in flipped-byte self-test keeps it from being vacuous.

## 26.3.0-6 (published) fails the 26.3.0-7 cert (homescoop#702)

`node scripts/browser-cert/python-range.mjs py-packaging --tarball ai-ecoverse-py-packaging-26.3.0-6.tgz --lock-only`
(npm's 26.3.0-6; this PR's `package/package.json` gives the floor 3.14.2-16, and
`cert/meta.json` the newest, 3.14.2-24), rc 1:

```
python-range: ok, … with @ai-ecoverse/wasix-python@3.14.2-16 resolves one python, node_modules/@ai-ecoverse/wasix-python 3.14.2-16
python-range: FAIL … with @ai-ecoverse/wasix-python@3.14.2-24:
  - a second python: node_modules/@ai-ecoverse/py-packaging/node_modules/@ai-ecoverse/wasix-python 3.14.2-16
```

26.3.0-7 (a repack of 26.3.0-6 with `">=3.14.2-16 <3.14.3"`) passes both.

The pure-Python py-packaging has no floor run (`--lock-only`): its import smoke and `cert/packaging.mjs` run on the newest python in ladder-pr's browser cert.

## Spec non-vacuous

`cert/packaging.mjs` asserts exact results (not just that the import works), and
`cert/import.mjs` asserts where the module was imported from and that no
nested python sits under the package.
