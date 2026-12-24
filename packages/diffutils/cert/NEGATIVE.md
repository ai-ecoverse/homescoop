# Negative proof (diffutils)

**Date:** 2026-10-09
No patches. Not in `scripts/ci-certified.json`. Runs on slicc-kernel 1.26.6
(Node entry).

## Known-bad build: the published 3.12.0

3.12.0 linked the `cli` shim profile as plain LDFLAGS (no fork, and not
whole-archive), so `execve`/`posix_spawn` were Emscripten's stubs. diff and
cmp work, but the checklist fails at sdiff, and diff3 fails the same way:

```
sdiff -w 30 x y: rc=2 stderr=sdiff: diff: Exec format error
diff3: fork: Function not implemented
```

3.12.0-1 links the `fork` profile (Asyncify) through
`homescoop_slicc_link_archive`, so both run diff as a child.

## Spec non-vacuous

Every case compares the exit status and the exact output against GNU
diffutils 3.12 run on the host.

## 3.12.0-3: no DWARF, no build paths (homescoop#908; 2026-10-17)

`node scripts/check-no-debug.mjs diffutils` (host-run's #908 check) fails on the published 3.12.0-2: 4 file(s) ship 1,990,081 bytes of DWARF.

The published 3.12.0-2 also has 8 occurrence(s) of the CI build directory `/tmp/homescoop-work` in bin/sdiff.wasm, bin/diff3.wasm, bin/diff.wasm (`__FILE__` strings and DWARF), so the bytes depend on where it was built.

3.12.0-3 is built with `-ffile-prefix-map` (the checkout as `/src`, WORK as `/build`, PREFIX as `/prefix`), and host-run strips every wasm module, archive and object with `llvm-objcopy --strip-debug`. The name section stays, and check-no-debug asserts that no other section is lost. The package code is unchanged, so its specs pass on 3.12.0-2 too; the negative is the #908 check.

## 3.12.0-4: shim drift (homescoop#1491; 2026-10-20)

3.12.0-4 links the updated `shims/slicc`: a failed posix_spawn `open()` file action returns its errno (#1302), an empty `envp` stays empty, getaddrinfo reads `/etc/hosts` first (#580), `slicc-env.js` builds the environment from the kernel's values only, and on kernels that don't answer uname(2) the node name comes from `/etc/hostname`, `HOSTNAME`, then `slicc`. On #1491, npm-parity found that the build differs from the published 3.12.0-3 in `THIRD-PARTY-NOTICES.md`, `bin/cmp`, `bin/diff`, `bin/diff.wasm`, `bin/diff3` and more, so this is a packaging bump. The package's own code is unchanged. `THIRD-PARTY-NOTICES.md` also gains the slicc-shims section that every wasm linking the shims now carries (homescoop#1388). The behaviour tests are `shims/slicc/test`'s spawn, resolve and uname tests.

## cert/users.mjs: diffutils as a user (homescoop#1220; 2026-12-20)

This is cert-only coverage, so the published 3.12.0-4 passes the new rows: `cert/users.mjs` and `checklist.mjs` pass on slicc-kernel 1.205.7 with users enforce. The cert kernel moves from 1.26.6 to 1.205.7, the dev pin. 1.26.6 predates users (>= 1.57.0), so `"users": "enforce"` checked nothing there, and `users.mjs` stops at its first line: `TypeError: Cannot read properties of undefined (reading 'add')`.

How each row fails:

- **diff -u, cmp and diff3 -m as cone in ~.** The published 3.12.0 (the `cli` shim profile, no fork) fails the diff3 row: `cone: diff3 -m y x z: rc=2 stderr=diff3: fork: Function not implemented`.
- **diff -r with root's 0700 `A/s`.** With `--users off` the kernel lets cone read `A/s`, and the row fails: `cone: diff -r A B: rc=1` (1 !== 2).

The expected bytes are GNU diffutils 3.12 run on the host as a non-root user, with `A/s` at mode 000: stdout `Only in A: only`, stderr `diff: A/s: Permission denied`, rc 2.

## 3.12.0-5: a current Emscripten and libc (2026-12-23)

diffutils is built with Emscripten 6.0.9 and its libc, through `scripts/emscripten-6-env.sh`. The `cert` job runs `libc.mjs` on the published 3.12.0-4, which fails with `musl-qsort: FAIL bin/diff.wasm: … current qsort 0 time(s), want 1`. The spec's other rows pass there: they cover the new libc.

## 3.12.0-6: file dates in TZ (homescoop#3117; 2026-12-23)

`diff -u` and `diff -c` print each file's date in the time zone that `TZ` names, as GNU diffutils does. Up to 3.12.0-5 they used Emscripten's `localtime()`, which ignores `TZ` and takes the browser's time zone. diff now links `shims/slicc/em6/slicc_tz.c`, which coreutils has used since 9.12.0-12.

The `cert` job runs `timezone.mjs` on the published 3.12.0-5, which fails with `TZ='Asia/Tokyo' diff -u`, or already at `TZ='UTC' diff -u` in a browser with another time zone. Upstream's `timezone` and `colors` tests fail on 3.12.0-5 too, and pass on 3.12.0-6.
