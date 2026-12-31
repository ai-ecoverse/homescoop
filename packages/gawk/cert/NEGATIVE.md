# Negative proof (gawk)

**Date:** 2026-10-07

## Empty wasm (spec not vacuous)

`prove-negative.mjs --package gawk` → FAIL (`WebAssembly.compile(): BufferSource argument is empty`).

## Patch reverted (emscripten-no-fork-popen.patch)

Remove `packages/gawk/emscripten-no-fork-popen.patch` and run
`FORCE=1 bash scripts/host-run.sh gawk` (2026-10-07). Build succeeds, but
`cert/checklist.mjs` fails: `system("echo sys-ok")` returns status 0 without
printing `sys-ok` (fork-based `gawk_system` / non-`PIPES_SIMULATED` path does
not run the child under slicc-kernel).

```text
AssertionError: The input did not match the regular expression /sys-ok/. Input:
'status 0\n'
```

**Good tarball:** `@ai-ecoverse/wasm-gawk@5.4.1-1` — system / getline pipe /
`print | cmd` all pass.

## /inet/tcp: the cli-profile build (5.4.1-1)

5.4.1-1 linked the `cli` shim profile, which has no `slicc_socket.c`, so
getaddrinfo and connect() were Emscripten's. `cert/inet.mjs` fails at the
first case, even for a numeric address (slicc-kernel 1.30.0, Node entry):

```
proxy rc=2 stderr=gawk: cmd. line:1: warning: remote host and port information (127.0.0.1, 3128) invalid: Name does not resolve
```

5.4.1-2 links `clinet` (cli + sockets): the round trip, the tailnet name,
"Connection refused" and "Name does not resolve" for an unknown host.

## 5.4.1-4: no DWARF, no build paths (homescoop#908; 2026-10-17)

`node scripts/check-no-debug.mjs gawk` (host-run's #908 check) fails on the published 5.4.1-3: 1 file(s) ship 2,252,568 bytes of DWARF.

The published 5.4.1-3 also has 2 occurrence(s) of the CI build directory `/tmp/homescoop-work` in bin/gawk.wasm (`__FILE__` strings and DWARF), so the bytes depend on where it was built.

5.4.1-4 is built with `-ffile-prefix-map` (the checkout as `/src`, WORK as `/build`, PREFIX as `/prefix`), and host-run strips every wasm module, archive and object with `llvm-objcopy --strip-debug`. The name section stays, and check-no-debug asserts that no other section is lost. The package code is unchanged, so its specs pass on 5.4.1-3 too; the negative is the #908 check.

## 5.4.1-5: extensions and -M documented (homescoop#681; 2026-10-20)

There's no behaviour change, so the negative is the documentation: `cert/extensions.mjs` reads the package README and fails on 5.4.1-4's README, which doesn't mention `-i inplace`, `--disable-extensions` or `-M`. The messages it pins come from npm's 5.4.1-4 (slicc-kernel 1.30.0, users enforce) and are unchanged in this build.

## 5.4.1-6: shim drift (homescoop#1491; 2026-10-20)

5.4.1-6 links the updated `shims/slicc`: a failed posix_spawn `open()` file action returns its errno (#1302), an empty `envp` stays empty, getaddrinfo reads `/etc/hosts` first (#580), `slicc-env.js` builds the environment from the kernel's values only, and on kernels that don't answer uname(2) the node name comes from `/etc/hostname`, `HOSTNAME`, then `slicc`. On #1491, npm-parity found that the build differs from the published 5.4.1-5 in the binaries (5.4.1-5 was published before the shims changed), so this is a packaging bump. The package's own code is unchanged. The behaviour tests are `shims/slicc/test`'s spawn, resolve and uname tests.

## 5.4.1-7: shim drift, posix_spawn marks dup'd stdio slots (homescoop#2369; 2026-12-04)

5.4.1-7 links the updated `shims/slicc/slicc_spawn.c`. After the `[target, source]` pairs for fds above 2, `posix_spawn` now sends one pair `[n, source]` for each stdio slot whose last file action is a dup2, so the kernel can tell `adddup2(n, n)` from an untouched close-on-exec fd (slicc-kernel#2460 reads it). The stdio array is unchanged, and older kernels skip the pairs. On #2371, npm-parity found that the build differs from the published 5.4.1-6 in `bin/gawk.wasm`, so this is a packaging bump. The package's own code is unchanged. The behaviour tests are `shims/slicc/test/spawn.test.mjs`'s close-on-exec cases, which fail with the old shim.

## cert/users.mjs: gawk as a user (homescoop#1221; 2026-12-20)

This is cert-only coverage, so the published 5.4.1-7 passes the new rows: `cert/users.mjs`, `checklist.mjs`, `extensions.mjs` and `inet.mjs` pass on slicc-kernel 1.205.7 with users enforce. The cert kernel moves from 1.30.0 to 1.205.7, the dev pin. 1.30.0 predates users (>= 1.57.0), so `"users": "enforce"` checked nothing there, and `users.mjs` stops at its first line: `TypeError: Cannot read properties of undefined (reading 'add')`.

How each row fails:

- **Reading and writing in ~ as cone.** One broken line that expects root's ids (`const ids = "0:0"`) fails with `'1000:1000 nums\n1000:1000 doubled\n'`: the files gawk writes as cone are cone's.
- **Root's 0600 `secret`.** With `--users off` cone's gawk reads it, and the row fails: `cone: gawk on root's 0600 secret: rc=0 stdout=s` (0 !== 2).

The message is upstream's. gawk 5.4.1 built natively on the host, run as a non-root user on a mode 000 file, gives ``gawk: fatal: cannot open file `secret' for reading: Permission denied``, rc 2. With a `BEGIN` rule in the program, upstream prefixes `cmd. line:1: `; the row's program has none.

## cert/extensions.mjs: the installed README and @load (homescoop#1221; 2026-12-20)

This is cert-only coverage, so the published 5.4.1-7 passes the new rows. `extensions.mjs` and the other specs pass on slicc-kernel 1.205.7 with users enforce.

How each row fails:

- **The installed README.** The spec used to read `packages/gawk/package/README.md` from the checkout, so it passed with any tarball. It now reads `/node_modules/@ai-ecoverse/wasm-gawk/README.md`. npm's 5.4.1-4, whose README has no extensions section, fails: `AssertionError: the installed README has its 'Not built: extensions and -M' section`.
- **The README's list.** A repack of 5.4.1-7 whose README drops `fork` from the list fails: `the README's list of extensions: …` (`- 'fork'`).
- **A shipped extension.** The spec counts an extension as shipped when the tarball has `lib/gawk/<name>.so`, where upstream's `make install` puts it. Three repacks of 5.4.1-7, each with one empty `.so` added, fail:
  - `inplace.so`: the spec runs its `-i inplace` case, and that fails: `inplace: bash -c cp f g && gawk -i inplace '{ print $0 * 2 }' g && cat g: stderr` is ``gawk: fatal: cannot open source file `inplace' for reading: No such file or directory``, not empty.
  - `ordchr.so`: `@ai-ecoverse/wasm-gawk ships ordchr.so, but its README lists ordchr among the extensions that don't load`.
  - `fnmatch.so`: `@ai-ecoverse/wasm-gawk ships fnmatch.so, but extensions.mjs has no @load case for it`.
- **An extension the tarball doesn't ship.** Each of the 12 `@load` rows expects upstream's bytes. gawk 5.4.1 built natively with `--disable-extensions --disable-mpfr` gives ``gawk: cmd. line:1: error: cannot open shared library `<name>' for reading: No such file or directory`` with rc 1 for an `@load` in the program text. For `-l`, it gives `gawk: fatal: …` with rc 2. A gawk that loaded the extension would print `loaded`, and the row fails on stdout.

The working `@load` cases (filefuncs `stat()`, ordchr, readdir, time and `-i inplace`) give the expected output with gawk 5.4.1 built natively with its extensions installed.

## 5.4.2-1: an unset variable in an indirect call (2026-12-22)

gawk 5.4.2's ChangeLog: "Fix problems with indirect calls." `cert/checklist.mjs` runs `BEGIN { f = "awk::strtonum"; print @f(n); print @f(n) }`, upstream's `indirectbuiltin10` test with a `print`.

- **5.4.1-7 from npm** fails: the first call prints 0, the second aborts with `Assertion failed: r->valref > 0`, rc 70. The `cert` job runs this row (`negatives` in `cert/meta.json`).
- **5.4.2** prints `0` twice.

`emscripten-no-fork-popen.patch` has 5.4.2's line numbers now and applies with no offset and `-F0`. The patched source is the same as with the old line numbers.

## 5.4.2-2: a current Emscripten and libc (2026-12-23)

gawk is built with Emscripten 6.0.9 and its libc, through `scripts/emscripten-6-env.sh`. The `cert` job runs `libc.mjs` on the published 5.4.2-1, which fails with `musl-qsort: FAIL bin/gawk.wasm: … musl current qsort 0 time(s), want 1`. The spec's other rows pass there: they cover the new libc. `scripts/test/gawk-build.test.mjs` fails on main, where `build.sh` uses emsdk 4.0.23.

## 5.4.2-2: an empty FS with --traditional (homescoop#2815; 2026-12-23)

`cert/traditional.mjs` on the published 5.4.1-7: **FAIL**, `an empty FS with --traditional: '1 \n'` instead of `3 b\n`, because 5.4.1 ignores an empty `FS` in traditional mode. The `cert` job runs this row (`negatives` in `cert/meta.json`).

## 5.4.2-3: strftime() and mktime() follow TZ (homescoop#3117; 2026-12-24)

The published 5.4.2-2 uses Emscripten's `localtime()` and `mktime()`, which ignore `TZ` and take the browser's time zone: `timezone.mjs` fails there with `TZ='Asia/Tokyo': …`, or already at `TZ='UTC'` in a browser with another time zone. 5.4.2-3 links `shims/slicc/em6/slicc_tz.c`.

## 5.4.2-4: a time that the clock skips (homescoop#3176; 2026-12-27)

`timezone.mjs` on the published 5.4.2-3: FAIL. `mktime("2024 03 31 02 30 00")` with `TZ=Europe/Berlin` is 1711845000, 01:30 before the change, and not 1711848600, 03:30 after it. cert/meta.json's `negatives` runs it on CI.

## 5.4.2-5: the summer time flag with a zone name (homescoop#3326; 2026-12-31)

`timezone.mjs` on the published 5.4.2-4: FAIL. With `TZ=America/New_York`, `mktime("2024 11 03 01 30 00 0")` and the same with `1` give one answer, although the clock shows 01:30 twice that day. cert/meta.json's `negatives` runs it on CI.
