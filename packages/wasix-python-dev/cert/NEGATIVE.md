## pair.mjs: the 0.0.0 name stub, and builds that aren't the pair (3.15.3-2; homescoop#2557; 2026-12-17)

The only earlier version, npm `@ai-ecoverse/wasix-python-dev@0.0.0` (the name stub, sha256 `44e86f5b…`, `package.json` and `README.md` only), fails `node packages/wasix-python-dev/cert/pair.mjs <stub.tgz>`: its version isn't packages/wasix-python's 3.15.3-2, its licence is `PSF-2.0 AND GPL-3.0-or-later`, it has no `homescoop.upstream`, and it lacks `LICENSE`, `THIRD-PARTY-NOTICES.md`, the archive, both `.pc` and the headers.

Built from the files npm `@ai-ecoverse/wasix-python@3.15.3-1` shipped (its `include/`, `lib/libpython3.15.a` and `lib/pkgconfig`, with this package's `package.json`, README, LICENSE and notices) and checked against 3.15.3-1 with those three paths removed and its version set to 3.15.3-2, the spec passes: 304 files, 3,619 archive symbols, all exported by that `bin/python.wasm`, and the 631 `pyconfig.h` names equal in its sysconfig. Each of these fails:

- Against npm 3.15.3-1 as published: `is @ai-ecoverse/wasix-python@3.15.3-1, not @ai-ecoverse/wasix-python@3.15.3-2` and `still ships include, lib/libpython3.15.a, lib/pkgconfig, which are this package's`.
- The same package with npm 3.15.0-1's build-only files: `patchlevel.h PY_VERSION is 3.15.0, homescoop.upstream 3.15.3`, and 13 of its 3,550 archive symbols (`mi_malloc_size`, `_mi_arena_collect`, …) are not exports of 3.15.3's `bin/python.wasm`.
- 3.15.3's files against npm 3.15.0-1's runtime (the three paths removed, version set to 3.15.3-2): 82 of 3,619 archive symbols are not its exports (`_Py_GetBuiltWithAssert`, `_PyBytes_ResizeKeepOnError`, …), and its sysconfig has no `HAVE_PTHREAD_NP_H`, which `pyconfig.h` undefines.
- A `host-wasix-python-prN/package.tgz` whose bytes differ from its `package.tgz.sha256`: `host-wasix-python-pr9/package.tgz is 24ad2af1…, its package.tgz.sha256 says d696178d…`.
- No runtime of the version, in this run or on npm: `@ai-ecoverse/wasix-python@3.15.3-2 is neither built in this run (no …/.homescoop-out/peers/host-wasix-python-prN) nor on the registry`.
