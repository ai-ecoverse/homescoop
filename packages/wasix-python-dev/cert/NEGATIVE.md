## pair.mjs: 3.15.3-12 is not this release's pair (3.15.3-13; homescoop#3495; 2027-01-01)

`node packages/wasix-python-dev/cert/pair.mjs` on npm `@ai-ecoverse/wasix-python-dev@3.15.3-12`, with npm wasix-python 3.15.3-12 as `--runtime`, fails one row: `@ai-ecoverse/wasix-python-dev@3.15.3-12: packages/wasix-python is 3.15.3-13; the two are one version, bump them together`. The spec is unchanged. This release comes from the same build as wasix-python 3.15.3-13. Only libffi changed, which isn't in this package.

## pair.mjs: 3.15.3-11 is not this release's pair (3.15.3-12; 2026-12-29)

`node packages/wasix-python-dev/cert/pair.mjs` on npm `@ai-ecoverse/wasix-python-dev@3.15.3-11`, with npm wasix-python 3.15.3-11 as `--runtime`, fails one row: `@ai-ecoverse/wasix-python-dev@3.15.3-11: packages/wasix-python is 3.15.3-12; the two are one version, bump them together`. The spec is unchanged. This release comes from the same build as wasix-python 3.15.3-12, against wasix-sysroot 2025.9.30-53.

## pair.mjs: 3.15.3-10 is not this release's pair (3.15.3-11; homescoop#3255; 2026-12-25)

`node packages/wasix-python-dev/cert/pair.mjs` on npm `@ai-ecoverse/wasix-python-dev@3.15.3-10`, with npm wasix-python 3.15.3-10 as `--runtime`, fails one row: `@ai-ecoverse/wasix-python-dev@3.15.3-10: packages/wasix-python is 3.15.3-11; the two are one version, bump them together`. The spec is unchanged. This release comes from the same build as wasix-python 3.15.3-11, against wasix-sysroot 2025.9.30-50.

## pair.mjs: 3.15.3-9 is not this release's pair (3.15.3-10; homescoop#3236; 2026-12-24)

`node packages/wasix-python-dev/cert/pair.mjs` on npm `@ai-ecoverse/wasix-python-dev@3.15.3-9`, with npm wasix-python 3.15.3-9 as `--runtime`, fails one row: `@ai-ecoverse/wasix-python-dev@3.15.3-9: packages/wasix-python is 3.15.3-10; the two are one version, bump them together`. The spec is unchanged. This release comes from the same build as wasix-python 3.15.3-10; its `pyconfig.h` no longer has `HAVE_SIGALTSTACK`.

## pair.mjs: 3.15.3-8 is not this release's pair (3.15.3-9; homescoop#2991, #2993; 2026-12-23)

`node packages/wasix-python-dev/cert/pair.mjs` on npm `@ai-ecoverse/wasix-python-dev@3.15.3-8`, with npm wasix-python 3.15.3-8 as `--runtime`, fails one row: `@ai-ecoverse/wasix-python-dev@3.15.3-8: packages/wasix-python is 3.15.3-9; the two are one version, bump them together`. The spec is unchanged. This release comes from the same build as wasix-python 3.15.3-9, against wasix-sysroot 2025.9.30-49 and ncurses 6.6.

## pair.mjs: 3.15.3-7 is not this release's pair (3.15.3-8; homescoop#2848; 2026-12-22)

`node packages/wasix-python-dev/cert/pair.mjs` on npm `@ai-ecoverse/wasix-python-dev@3.15.3-7` (sha256 `ce55c037…`), with npm wasix-python 3.15.3-7 (sha256 `6a8f5de2…`) as `--runtime`, fails one row: `@ai-ecoverse/wasix-python-dev@3.15.3-7: packages/wasix-python is 3.15.3-8; the two are one version, bump them together`. Every other row passes. The spec is unchanged. This release comes from the same build as wasix-python 3.15.3-8, so its headers and `libpython3.15.a` are built against SQLite 3.55.0, xz 5.8.5, zlib 1.4 and wasix-sysroot 2025.9.30-48.

## pair.mjs: 3.15.3-6 is not this release's pair (3.15.3-7; homescoop#1634; 2026-12-21)

`node packages/wasix-python-dev/cert/pair.mjs` on npm `@ai-ecoverse/wasix-python-dev@3.15.3-6` (sha256 `92dd62fd…`), with npm wasix-python 3.15.3-6 (sha256 `f87dbaf3…`) as `--runtime`, fails one row: `@ai-ecoverse/wasix-python-dev@3.15.3-6: packages/wasix-python is 3.15.3-7; the two are one version, bump them together`. Every other row passes. The spec is unchanged. This release comes from the same build as wasix-python 3.15.3-7, whose only change is `"loopSignals": true` on its command entries in `package.json`. The headers, `libpython3.15.a` and the `.pc` files are built as for 3.15.3-6.

## pair.mjs: 3.15.3-5's .pc files name the build machine (3.15.3-6; homescoop#2611; 2026-12-19)

`node packages/wasix-python-dev/cert/pair.mjs` on npm `@ai-ecoverse/wasix-python-dev@3.15.3-5` (sha256 `134634bf…`), with npm wasix-python 3.15.3-5 (sha256 `4df73d16…`) as `--runtime`, fails 10 rows:

- the version row: `packages/wasix-python is 3.15.3-6`;
- both `.pc` files' `prefix is '/tmp/homescoop-wasix-python/prefix', not ${pcfiledir}/../..`;
- `names a build-machine path: lib/pkgconfig/python-3.15-embed.pc (/tmp/homescoop), lib/pkgconfig/python-3.15.pc (/tmp/homescoop)`. No other file of the package names one;
- all four `pkg-config` `--libs` rows. `--static --libs python-3.15-embed` gives `-L/tmp/homescoop-wasix-python/prefix/lib -lpython3.15 -ldl /tmp/homescoop-wasix-python/stubs/libpython-wasix-stubs.a -Wl,-u,_ZTH5errno -Wl,--export=_ZTH5errno -Wl,-u,__cxa_thread_atexit_impl -Wl,--export=__cxa_thread_atexit_impl -Wl,-u,mprotect -Wl,--export=mprotect -Wl,--wrap=__lookup_name -lwasi-emulated-getpid -lwasi-emulated-process-clocks -lpthread`;
- `--cflags python-3.15-embed` gives `-I/tmp/homescoop-wasix-python/prefix/include/python3.15`;
- so wasixcc, with only those cflags, fails: `fatal error: 'Python.h' file not found`.

The rows that were already there pass. The same two tarballs with this release's `.pc` files pass every row: build.sh's rewrite, applied to 3.15.3-5's, with both versions set to 3.15.3-6. The `.pc` files then have `prefix=${pcfiledir}/../..` and `Libs.private: -ldl -lwasi-emulated-getpid -lwasi-emulated-process-clocks -lpthread`. wasixcc 0.4.7 on wasix-sysroot 2025.9.30-47 compiles `#include <Python.h>` with `-I<package>/lib/pkgconfig/../../include/python3.15`.

A program that embeds Python still doesn't link from those flags alone. The same embedder, linked with them against 3.15.3-5's archive, leaves 673 symbols undefined: mpd_*, SSL_*, sqlite3_*, PyExpat_XML_*, rl_*, ffi_*, lzma_*, BZ2_*, zlib's and others. The libraries that the archive's static standard-library modules call aren't in the package, and upstream's `python-embed.pc` (`Libs.private: @LIBS@`) doesn't name them either.

## pair.mjs: 3.15.3-4 is not this release's pair (3.15.3-5; homescoop#2461, #2141; 2026-12-18)

`node packages/wasix-python-dev/cert/pair.mjs` on npm `@ai-ecoverse/wasix-python-dev@3.15.3-4` (sha256 `ae6b88c1…`), with npm wasix-python 3.15.3-4 as `--runtime`, fails: `@ai-ecoverse/wasix-python-dev@3.15.3-4: packages/wasix-python is 3.15.3-5; the two are one version, bump them together`. The spec is unchanged. This release's package comes from the same build as wasix-python 3.15.3-5, which links OpenSSL 3.5.10 and `lookup_name_wrap.c`: `libpython3.15.a`'s `_ssl` and `_hashlib` objects are compiled against OpenSSL 3.5.10's headers, and both `.pc` files' `Libs.private`, which is configure's `LIBS`, gains `-Wl,--wrap=__lookup_name`.

## pair.mjs: the 0.0.0 name stub, and builds that aren't the pair (3.15.3-2; homescoop#2557; 2026-12-17)

The only earlier version, npm `@ai-ecoverse/wasix-python-dev@0.0.0` (the name stub, sha256 `44e86f5b…`, `package.json` and `README.md` only), fails `node packages/wasix-python-dev/cert/pair.mjs <stub.tgz>`: its version isn't packages/wasix-python's 3.15.3-2, its licence is `PSF-2.0 AND GPL-3.0-or-later`, it has no `homescoop.upstream`, and it lacks `LICENSE`, `THIRD-PARTY-NOTICES.md`, the archive, both `.pc` and the headers.

Built from the files npm `@ai-ecoverse/wasix-python@3.15.3-1` shipped (its `include/`, `lib/libpython3.15.a` and `lib/pkgconfig`, with this package's `package.json`, README, LICENSE and notices) and checked against 3.15.3-1 with those three paths removed and its version set to 3.15.3-2, the spec passes: 304 files, 3,619 archive symbols, all exported by that `bin/python.wasm`, and the 631 `pyconfig.h` names equal in its sysconfig. Each of these fails:

- Against npm 3.15.3-1 as published: `is @ai-ecoverse/wasix-python@3.15.3-1, not @ai-ecoverse/wasix-python@3.15.3-2` and `still ships include, lib/libpython3.15.a, lib/pkgconfig, which are this package's`.
- The same package with npm 3.15.0-1's build-only files: `patchlevel.h PY_VERSION is 3.15.0, homescoop.upstream 3.15.3`, and 13 of its 3,550 archive symbols (`mi_malloc_size`, `_mi_arena_collect`, …) are not exports of 3.15.3's `bin/python.wasm`.
- 3.15.3's files against npm 3.15.0-1's runtime (the three paths removed, version set to 3.15.3-2): 82 of 3,619 archive symbols are not its exports (`_Py_GetBuiltWithAssert`, `_PyBytes_ResizeKeepOnError`, …), and its sysconfig has no `HAVE_PTHREAD_NP_H`, which `pyconfig.h` undefines.
- A peer artifact whose bytes differ from its `package.tgz.sha256` (`scripts/peer-tarball.mjs`, which finds the artifact both in a `host-wasix-python-prN/` directory and flat in `.homescoop-out/peers/`, where download-artifact puts a single peer): `…/package.tgz is 5eb04fcf…, its package.tgz.sha256 says e965aebc…`.
- No runtime of the version, in this run or on npm: `@ai-ecoverse/wasix-python@3.15.3-2 is neither built in this run (no host-wasix-python-prN artifact in …/.homescoop-out/peers) nor on the registry`. This PR's first run (ladder-build 50096389586) failed this way: download-artifact had put the single peer flat in `.homescoop-out/peers/`, where 5d13d9a9's own lookup didn't look.

This PR's artifacts of that run pass: `host-wasix-python-dev-pr2565` (304 files) against `host-wasix-python-pr2565` (2,419 files, sha256 `740ef95d…`), all 3,619 archive symbols exported and the 631 `pyconfig.h` names equal. Its `include/`, `lib/libpython3.15.a` and `lib/pkgconfig` are byte for byte what npm 3.15.3-1 shipped.

## pair.mjs licence rows: the first head's package said PSF-2.0 alone (3.15.3-2; homescoop#2557; 2026-12-17)

`host-wasix-python-dev-pr2565` of ladder-build run 50096389586 (head 5d13d9a9, license `PSF-2.0`, notices with the `Doc/license.rst` block only) fails `pair.mjs` against that run's `host-wasix-python-pr2565`:

- **No list line for each component:** THIRD-PARTY-NOTICES.md has no `- ` line naming mimalloc, SipHash, Mersenne Twister, getaddrinfo and getnameinfo, cfuhash, Global Unbounded Sequences, strtod and dtoa, or the Unicode Character Database, with their licences and objects. The archive has all eight: obmalloc.o (`mi_malloc`), pyhash.o (`_Py_KeyedHash`, siphash13 inlined), _randommodule.o, socketmodule.o (`fake_getaddrinfo`, from getaddrinfo.c), hashtable.o, qsbr.o, dtoa.o, unicodedata.o and unicodectype.o.
- **The wrong licence:** `license is 'PSF-2.0', but the files hold BSD-2-Clause AND BSD-3-Clause AND MIT AND PSF-2.0 AND Unicode-3.0 AND dtoa`.
- **A different CPython section:** the runtime's `## CPython 3.15.3: incorporated software (Doc/license.rst)` section is not this package's byte for byte, because the runtime's also has HACL*'s MIT notice.

The archive's 263 objects (`llvm-nm` of the bitcode, local symbols included) define nothing of expat, libmpdec or HACL*. pyexpat.o, _decimal.o, sha2module.o and the other hash modules only reference `PyExpat_XML_*`, `mpd_*` and `_Py_LibHacl_*`, which python.wasm links from Modules/expat, libmpdec and libHacl_*.a. The headers they include declare functions and define no code (`EXTINLINE` is empty outside MSVC). The same package with this release's notices (the list, and the runtime's CPython section with HACL*'s notice) and license passes. Without SipHash's line and with `PSF-2.0 AND MIT`, it fails both rows.
