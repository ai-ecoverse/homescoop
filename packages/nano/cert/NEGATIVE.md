# Negative proof (nano)

**Date:** 2026-10-09
No patches. Not in `scripts/ci-certified.json`.

## Empty wasm

With `bin/nano.wasm` truncated to 0 bytes, the checklist fails at the first
`nano` (slicc-kernel 1.23.0, Node entry; certified on 1.26.6):

```
CompileError: WebAssembly.compile(): BufferSource argument is empty
```

## Known-bad build: no terminal fallbacks

`build.sh` with `--with-fallbacks=dumb` instead of
`xterm-256color,xterm,vt100,dumb` (built locally, not committed): nano
cannot open the kernel's `xterm-256color` terminal, and the checklist fails:

```
+ 'Error opening terminal: xterm-256color.\n'
- 'Standard input is not a terminal\n'
```

## Spec non-vacuous

Every pty case must reach its prompts (`[ New File ]`, `Write to File:`,
`[ Wrote 2 lines ]`, `Save modified buffer?`) and exit by itself. The saved
files are compared byte for byte, including UTF-8 text, and the discard
case checks that the file did not change.

## 8.7.1-5: no DWARF, no build paths (homescoop#908; 2026-10-17)

`node scripts/check-no-debug.mjs nano` (host-run's #908 check) fails on the published 8.7.1-4: 1 file(s) ship 1,497,146 bytes of DWARF.

The published 8.7.1-4 also has 13 occurrence(s) of the CI build directory `/tmp/homescoop-work` in bin/nano.wasm (`__FILE__` strings and DWARF), so the bytes depend on where it was built.

8.7.1-5 is built with `-ffile-prefix-map` (the checkout as `/src`, WORK as `/build`, PREFIX as `/prefix`), and host-run strips every wasm module, archive and object with `llvm-objcopy --strip-debug`. The name section stays, and check-no-debug asserts that no other section is lost. The package code is unchanged, so its specs pass on 8.7.1-4 too; the negative is the #908 check.

## 8.7.1-6: nano -G lock files (homescoop#866; 2026-10-20)

`cert/locking.mjs`: wasm-nano 8.7.1-3, -4 and -5 link Emscripten's strong `getpwuid` stub, which never finds a user, so `nano -G` prints `[ Couldn't determine my identity for lock file ]` and writes no `.f.txt.swp` (#866's repro, slicc-kernel 1.110.5 and 1.26.6 under users enforce). On npm's 8.7.1-5 with slicc-kernel 1.132.1, `cert/locking.mjs` fails 2 of 5 assertions: the identity message, and no lock file. A local build of this branch with `$(homescoop_slicc_wrap_pwd)` passes, along with checklist.mjs, on slicc-kernel 1.132.1 under users enforce. The cert kernel moves there from 1.26.6, which has no users API for `addUser`.

## 8.7.1-7: shim drift (homescoop#1491; 2026-10-20)

8.7.1-7 links the updated `shims/slicc`: a failed posix_spawn `open()` file action returns its errno (#1302), an empty `envp` stays empty, getaddrinfo reads `/etc/hosts` first (#580), `slicc-env.js` builds the environment from the kernel's values only, and on kernels that don't answer uname(2) the node name comes from `/etc/hostname`, `HOSTNAME`, then `slicc`. On #1491, npm-parity found that the build differs from the published 8.7.1-6 in `THIRD-PARTY-NOTICES.md`, so this is a packaging bump. The package's own code is unchanged. `THIRD-PARTY-NOTICES.md` also gains the slicc-shims section that every wasm linking the shims now carries (homescoop#1388). The behaviour tests are `shims/slicc/test`'s spawn, resolve and uname tests.

## 8.7.1-8: the lock warning, `~user/` and the users kernel (homescoop#1450, #1451; 2026-10-21)

`cert/locking.mjs` now also opens `f.txt` a second time while ed's first `nano -G` holds the lock and expects `being edited by ed (with nano 8.7.1, PID`, and in a new `g.txt` inserts `~ed/f.txt` with ^R (nano expands `~user` with getpwent, which `homescoop_slicc_wrap_pwd` also redirects to the passwd shim) and compares the saved bytes. On npm's 8.7.1-5 with slicc-kernel 1.132.1 under users enforce, `run.mjs --spec locking.mjs` fails 6 of 9 assertions: the identity message, no lock file, no lock warning (the second session times out on its expect), `^R ~ed/f.txt` never reaches `[ Read 2 lines ]`, and `g.txt` is missing and empty. npm's 8.7.1-7 passes the same run, so this release changes no code; it is a packaging bump.

#1450 (locking.mjs crashed on the old 1.26.6 pin, which has no `kernel.users`) was fixed by 8.7.1-6's move to 1.132.1. The new `scripts/test/cert-users-kernel.test.mjs` keeps it fixed for every recipe: a cert spec that calls `addUser` or runs as `user:` must pin a kernel at or above 1.44.0. With `packages/nano/cert/meta.json` from before that move (`slicc-kernel@1.26.6`), the test fails with `nano: locking.mjs add or switch users, but the cert kernel 1.26.6 has no kernel.users (slicc-kernel >= 1.44.0)`.

8.7.1-8 also comes off `scripts/reproducible-pending.json` (homescoop#808): ladder-pr's `reproducible` job rebuilds it from a second path and compares the tarballs byte for byte.

## 9.4.0-1: nano 9.4 (homescoop#2848; 2026-12-22)

Three new specs fail on the published 8.7.1-8, as root in each case; the `cert` job runs them (`negatives` in `meta.json`):

- `history-dir.mjs` (CVE-2026-6842, fixed in 9.0): `root: what nano makes for its history is only for the user`.
- `percent-names.mjs` (CVE-2026-6390 and CVE-2026-6843, fixed in 9.0): `root: nano shows a name with a % in it as it is, at the start and after a switch to that buffer`.
- `version9.mjs`: `root: M-> scrolls the view to the right`. nano 8 uses `M->` for the next buffer.

`programs.mjs` is coverage: 8.7.1-8 passes it too. nano starts every program from a child of `fork()`, and this build has no fork (`nano.wasm` imports none), so each command reports it and nano goes on.

## 9.4.0-2: a current Emscripten and libc (2026-12-23)

nano is built with Emscripten 6.0.9 and its libc, through `scripts/emscripten-6-env.sh`. The `cert` job runs `libc.mjs` on the published 9.4.0-1, which fails with `musl-qsort: FAIL bin/nano.wasm: … current qsort 0 time(s), want 1`. The spec's other rows pass there: they cover the new libc.
