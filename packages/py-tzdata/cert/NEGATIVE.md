# py-tzdata: negative proof

## 2026.6.0-1: two zones 2026.4.0-5 gets wrong (homescoop#2848)

`cert/tzdata.mjs` on npm's 2026.4.0-5 (`negatives` in `cert/meta.json`, run by the `cert` job) fails: 2026-12-15 12:00 UTC is `07:00 CST -0500` in America/Havana and `06:00 CST -0600` in America/Winnipeg. IANA 2026e moved Manitoba to UTC-5 for good and 2026f keeps Cuba on UTC-4 until November 2027, so 2026.6.0-1 gives `08:00 CDT -0400` and `07:00 EST -0500`. PyPI's tzdata 2026.4 and 2026.6 wheels give the same four values on CPython 3.14.

## 2026.4.0-5, rebuilt and compared (homescoop#1856, #808)

py-tzdata is rebuilt and compared from 2026.4.0-5, with no release. homescoop#2766 took it off `scripts/reproducible-pending.json`, so a pull request that touches the recipe makes ladder-build build it twice, the second time from another directory, WORK and user, and `reproducible` requires both `package.tgz` to be byte-identical. `npm-parity` compares the build with npm's 2026.4.0-5. `scripts/stage-pure-wheel.sh` extracts tzdata-2026.4-py2.py3-none-any.whl into `lib/python3/site-packages` with no .pyc and sets every mode (755 for directories, 644 for files), and `npm pack` writes fixed mtimes, so neither the build path nor the build time reaches the tarball, and no `same_path:` is needed.

homescoop#2755's reproducible job is the proof: on its runs, host-build and rebuild both give `package.tgz` sha256 `6e3a4cab78cffc16966450944d9234b1fab98472e7b3f1639ba50dc1ebbf4e24`, which is also the sha256 of npm's 2026.4.0-5 tarball, and npm-parity says `same`.

**What fails without it:** while py-tzdata is on `scripts/reproducible-pending.json`, `node scripts/classify-touched-packages.mjs` leaves it out of the `rebuild` set, so ladder-build never builds it a second time and nothing compares the two builds.

## The version-neutral release (homescoop#1283; 2026-10-20)

The previous revision declares `lib/python3.14/site-packages` and ships `__pycache__/*.cpython-314.pyc`. On wasix-python 3.15 it imports only because discovery adds the declared path, and its .pyc are dead weight: 3.15 ignores them. The bios `.pth` writer lists the `python3.14` path explicitly. This release stages into `lib/python3/site-packages` with no .pyc. Every spec passes on wasix-python 3.14.2-28 and 3.15.0-3 (slicc-kernel 1.125.0), and cert/record.mjs asserts there's no .pyc.

## 2026.4.0-3 (homescoop#625): 2026.4.0-2 behaves the same; main couldn't build it

**2026.4.0-2 is byte-equivalent in behaviour.** npm's 2026.4.0-2 passes all three specs on slicc-kernel 1.102.6's Node entry (2026-10-16): `import.mjs`, `tzdata.mjs` and `record.mjs`. Its files are tzdata-2026.4-py2.py3-none-any.whl's, by RECORD, and its `.pyc` match their sources. 2026.4.0-3 changes how the package is built, not what it does. It stages the pinned wheel with `scripts/stage-pure-wheel.sh` and compiles its `.pyc` in CI. The only difference in the tarball is the build path compiled into the `.pyc` (importlib replaces it with the installed path at import).

**What fails without this release:** main can't build 2026.4.0-2. `host-run.sh py-tzdata` stops with `missing packages/py-tzdata/package/lib/python3.14/site-packages (stage pure wheel into package/ first)`, so ladder-pr's host-build failed for any PR that touched the recipe, and npm-parity couldn't compare it (#625).

**The specs aren't vacuous.** `record.mjs` checks itself on every run. It copies the site-packages, flips one byte of the first `.py`, and has to report exactly that file as a RECORD mismatch, and its `.pyc` as stale. `import.mjs` checks where the module came from, and `tzdata.mjs` asserts exact results.
