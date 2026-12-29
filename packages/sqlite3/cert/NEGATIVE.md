# Negative proof (sqlite3)

**Date:** 2026-10-14, slicc-kernel 1.81.0, on a local build of 3.54.0-1.
This is the first cert/ for sqlite3, so it isn't in `scripts/ci-certified.json`.

## Empty wasm

```
browser-cert: FAIL packages/sqlite3/cert/checklist.mjs
Error: Error: WebAssembly.compile(): BufferSource argument is empty
prove-negative: ok — cert failed on bad sqlite3 tarball (status 1)
```

## The published 3.53.4

The checklist fails at its first check against `@ai-ecoverse/wasm-sqlite3`
3.53.4:

```
AssertionError [ERR_ASSERTION]: The input did not match the regular expression /^3\.54\.0 \d{4}-\d\d-\d\d /.
```

Every other case compares exact stdout (CSV with CRLF rows, JSON, list
mode) or exact rc and error text, so wrong output fails too. There are no
patches.

## WAL (3.54.0-2)

Against the published 3.54.0-1 (built without `SQLITE_OMIT_WAL`), the WAL
case fails: `pragma journal_mode=wal` answers `wal`, and the statements after it fail with
`Error in 2nd command line argument: disk I/O error`, rc 1. Every later open
of the file fails with `disk I/O error (10)` (homescoop#344).

## Host WAL databases (3.54.0-3)

Against the published 3.54.0-2, on slicc-kernel 1.94.0, the binary
behaves the same: `cert/host-wal.db` fails read-write and `-readonly` with
`file is not a database (26)`, rc 1. The checklist then fails at the README
check, because -2's README doesn't cover host WAL databases:

```
browser-cert: FAIL packages/sqlite3/cert/checklist.mjs
AssertionError [ERR_ASSERTION]: README: host WAL databases
  expected: /WAL-format database made on a host/,
```

## 3.54.0-6: no DWARF, no build paths (homescoop#908; 2026-10-17)

The published 3.54.0-5 also has 1 occurrence(s) of the CI build directory `/tmp/homescoop-work` in bin/sqlite3.wasm (`__FILE__` strings and DWARF), so the bytes depend on where it was built.

3.54.0-6 is built with `-ffile-prefix-map` (the checkout as `/src`, WORK as `/build`, PREFIX as `/prefix`), and host-run strips every wasm module, archive and object with `llvm-objcopy --strip-debug`. The name section stays, and check-no-debug asserts that no other section is lost. The package code is unchanged, so its specs pass on 3.54.0-5 too; the negative is the #908 check.

## 3.54.0-7: shim drift (homescoop#1491; 2026-10-20)

3.54.0-7 links the updated `shims/slicc`: a failed posix_spawn `open()` file action returns its errno (#1302), an empty `envp` stays empty, getaddrinfo reads `/etc/hosts` first (#580), `slicc-env.js` builds the environment from the kernel's values only, and on kernels that don't answer uname(2) the node name comes from `/etc/hostname`, `HOSTNAME`, then `slicc`. On #1491, npm-parity found that the build differs from the published 3.54.0-6 in `THIRD-PARTY-NOTICES.md`, `bin/sqlite3` and `bin/sqlite3.wasm`, so this is a packaging bump. The package's own code is unchanged. `THIRD-PARTY-NOTICES.md` also gains the slicc-shims section that every wasm linking the shims now carries (homescoop#1388). The behaviour tests are `shims/slicc/test`'s spawn, resolve and uname tests.

## 3.54.0-8: locks across processes and tabs (homescoop#762, #952, #1215; 2026-10-22)

The README replaces "Use one process per database at a time" with the lock floors: cross-process locks on slicc-kernel 1.100.0 or later (homescoop#513), cross-tab locks since 1.119.0 (slicc-kernel#944), coherent cross-tab writes since 1.120.1 (slicc-kernel#949) and cross-tab opens since 1.122.3 (slicc-kernel#950), with one process per database on older kernels. The binary is unchanged. Run locally on slicc-kernel 1.143.5, users enforce, with wasm-bash 5.3.0-22, wasm-coreutils 9.12.0-12 and wasix-python 3.15.0-4.

Against the published 3.54.0-7, the checklist fails at the README check; `locks.mjs` and `users.mjs` pass, since the binary is the same:

```
browser-cert: FAIL packages/sqlite3/cert/checklist.mjs
AssertionError [ERR_ASSERTION]: README: cross-process locks (homescoop#762)
  expected: /SQLite's file locks work between processes/,
cert-run: FAIL sqlite3 fail
```

`locks.mjs` with wasix-python 3.14.2-21 (before python's locks went through the kernel) fails at its first race: python's insert goes through while the CLI holds `begin immediate`, and the CLI's commit then fails, so its row is lost. This is homescoop#513's data:

```
a-held
a-running
b=0
a-still-running
a=1
--- a
Error near line 4: disk I/O error
--- b
py-inserted py-try
```

`users.mjs` (homescoop#1215) is coverage: it also holds on 3.54.0-7.

## 3.54.1-1: the version check reads the package (homescoop#1791; 2026-10-23)

Upstream 3.54.1 (Renovate #1788). The checklist used to assert the literal
`3.54.0` for `sqlite3 -version` and `sqlite_version()`, so every upstream bump
failed the cert on a correct build. `builtVersion()` now takes the expected
version from the installed `package.json`'s `homescoop.upstream` (which
check-package-meta keeps equal to recipe.yaml's `version`) and asserts that
the binary reports exactly that: the `-version` line starts with it and a
date, and `sqlite_version()` is it. The spec names no version, so the compat
sweep can also run it on older published tarballs.

`scripts/test/sqlite3-cert-version.test.mjs` is the negative: a deliberately
wrong expected version (`3.54.0` or `3.5.1` against a 3.54.1 binary) fails,
a binary reporting `3.54.0` or `3.54.10` under a package naming 3.54.1 fails,
a `sqlite_version()` that disagrees with `-version` fails, and a package with
no `homescoop.upstream` fails. On the old checklist the test fails at import
(no `builtVersion` export), and its source check finds the version literal.

## 3.54.1-2: shim drift, posix_spawn marks dup'd stdio slots (homescoop#2369; 2026-12-04)

3.54.1-2 links the updated `shims/slicc/slicc_spawn.c`. After the `[target, source]` pairs for fds above 2, `posix_spawn` now sends one pair `[n, source]` for each stdio slot whose last file action is a dup2, so the kernel can tell `adddup2(n, n)` from an untouched close-on-exec fd (slicc-kernel#2460 reads it). The stdio array is unchanged, and older kernels skip the pairs. On #2371, npm-parity found that the build differs from the published 3.54.1-1 in `bin/sqlite3.wasm`, so this is a packaging bump. The package's own code is unchanged. The behaviour tests are `shims/slicc/test/spawn.test.mjs`'s close-on-exec cases, which fail with the old shim.

## 3.55.0-1: `.if` scripts and the JSON changes (homescoop#2534; 2026-12-16)

Upstream 3.55.0 (Renovate #2532) adds the CLI's `.if`, `.elseif`, `.else` and
`.endif`, lets a JSON5 object label be a keyword such as `Infinity`, and reads
an integer literal too large for 64 bits as the nearest double. `cert/if.mjs`
and `cert/json.mjs` cover them. The package isn't rebuilt, so the cert job
runs them on the published 3.55.0-1 tarball.

Run locally on slicc-kernel 1.143.5, users enforce, on the published
tarballs (`run.mjs --cert` on a copy of the two specs, whose meta.json leaves
out wasix-python, which only `locks.mjs` needs): 3.55.0-1 passes both specs,
and 3.54.1-2 fails both:

```
browser-cert: FAIL <cert>/if.mjs
AssertionError [ERR_ASSERTION]: sqlite3 c.db: rc 1
one
two
other
if-skipped
else-taken
inner-skipped
outer
outer-else-skipped
2
Error: unknown command or invalid arguments:  "if". Enter ".help" for help
Error: unknown command or invalid arguments:  "elseif". Enter ".help" for help
browser-cert: FAIL <cert>/json.mjs
AssertionError [ERR_ASSERTION]: select json('{Infinity:1,NaN:2,true:3,false:4,null:5}');: rc 1
Error in 2nd command line argument: malformed JSON
```

3.54.1 doesn't know the four dot-commands, so it runs every branch, including
the insert under `.if 0` (the count is 2), and exits 1. The JSON rows one at a
time on 3.54.1-2: both keyword-label rows fail with `malformed JSON`, rc 1;
`json('[0x10000000000000000]')` prints `[9.0e999]`, an infinity; its
`json_extract`, with either sign and through `jsonb()`, fails with
`malformed JSON`, rc 1. The decimal row and `json('{a:Infinity}')` give the
same output on both versions, so they are coverage.

## 3.55.0-2: upstream's FTS5 fixes (2026-12-23)

`cert/fts5.mjs` uses full-text search the normal way and passes on 3.55.0-1
up to its last row. That row reads the hidden column named after the FTS5
table, which upstream changed from an integer to NULL as part of the fixes. All
fixes are in one patch file, so this row stands for all of them. The cert job
runs the spec on the published 3.55.0-1 and expects that row to fail
(`negatives` in `meta.json`).

## 3.55.0-3: a current Emscripten and libc (2026-12-23)

sqlite3 is built with Emscripten 6.0.9 and its libc, through `scripts/emscripten-6-env.sh`. The `cert` job runs `libc.mjs` on the published 3.55.0-2, which fails with `THIRD-PARTY-NOTICES.md names Emscripten 4.0.23, not 6.0.9`. The spec's other rows pass there: they cover the new libc.

Datetime(..., 'localtime') and 'utc' follow TZ, through `shims/slicc/em6/slicc_tz.c`. The published 3.55.0-2 uses Emscripten's `localtime()`, which ignores `TZ` and takes the browser's time zone: `timezone.mjs` fails there with `TZ='Asia/Tokyo': …`, or already at `TZ='UTC'` in a browser with another time zone.

## 3.55.0-4: two more of upstream's FTS5 fixes (2026-12-29)

`fts5-cve-fixes.patch` also has the commits for CVE-2026-161338 and
CVE-2026-161339. build.sh stops when the source it compiles doesn't have them.
Normal use of FTS5 gives the same results with and without them, so
`cert/fts5.mjs` fails on the published 3.55.0-3 only at the row that looks for
the two commits in THIRD-PARTY-NOTICES.md (`negatives` in `meta.json`).
