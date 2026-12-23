# Negative proof (grep)

**Date:** 2026-10-07

## Empty wasm (spec not vacuous)

`prove-negative.mjs --package grep` → FAIL (`WebAssembly.compile(): BufferSource argument is empty`).

## Patch reverted (gnulib-emscripten-locale.patch)

Remove `packages/grep/gnulib-emscripten-locale.patch` and run `bash scripts/host-run.sh grep`
(2026-10-07, homescoop worktree).

**Result:** compile fails:

```text
getlocalename_l-unsafe.c:661:3: error: "Please port gnulib getlocalename_l-unsafe.c to your platform! Report this to bug-gnulib."
gmake[4]: *** [Makefile:6769: getlocalename_l-unsafe.o] Error 1
```

**Good tarball:** `@ai-ecoverse/wasm-grep@3.12.0-3` — `cert/checklist.mjs` passes
(match, no-match exit 1, `LC_ALL=C` grep).

## 3.12.0-6: no DWARF, no build paths (homescoop#908; 2026-10-17)

`node scripts/check-no-debug.mjs grep` (host-run's #908 check) fails on the published 3.12.0-5: 1 file(s) ship 963,454 bytes of DWARF.

The published 3.12.0-5 also has 2 occurrence(s) of the CI build directory `/tmp/homescoop-work` in bin/grep.wasm (`__FILE__` strings and DWARF), so the bytes depend on where it was built.

3.12.0-6 is built with `-ffile-prefix-map` (the checkout as `/src`, WORK as `/build`, PREFIX as `/prefix`), and host-run strips every wasm module, archive and object with `llvm-objcopy --strip-debug`. The name section stays, and check-no-debug asserts that no other section is lost. The package code is unchanged, so its specs pass on 3.12.0-5 too; the negative is the #908 check.

## 3.12.0-7: grep -P, egrep and fgrep (homescoop#680, #645; 2026-10-20)

The `@ai-ecoverse/wasm-grep@3.12.0-6` tarball from npm, slicc-kernel 1.132.1, users enforce:

- `cert/perl-regexp.mjs`: FAIL. `grep -P \d p.txt` gives `grep: Perl matching not supported in a --disable-perl-regexp build`, rc 2.
- `cert/egrep-fgrep.mjs`: FAIL. `egrep 'a|z' e.txt` prints nothing with rc 1, because it ran as BRE grep.

This branch's build passes both, plus checklist.mjs, on the same kernel.

## 3.12.0-8: shim drift (homescoop#1491; 2026-10-20)

3.12.0-8 links the updated `shims/slicc`: a failed posix_spawn `open()` file action returns its errno (#1302), an empty `envp` stays empty, getaddrinfo reads `/etc/hosts` first (#580), `slicc-env.js` builds the environment from the kernel's values only, and on kernels that don't answer uname(2) the node name comes from `/etc/hostname`, `HOSTNAME`, then `slicc`. On #1491, npm-parity found that the build differs from the published 3.12.0-7 in `bin/grep` and `bin/grep.wasm`, so this is a packaging bump. The package's own code is unchanged. The behaviour tests are `shims/slicc/test`'s spawn, resolve and uname tests.

## cert/users.mjs: grep as a user (homescoop#1222; 2026-12-20)

This is cert-only coverage, so the published 3.12.0-8 passes the new rows: `cert/users.mjs` and the other specs pass on the dev-pin slicc-kernel 1.205.7 (grep's cert names no kernel) with users enforce.

How each row fails:

- **grep -n, -c and -rn as cone in ~.** One broken line, `'3:beta\n'` for `grep -n beta hay.txt`, fails with `'2:beta\n'`.
- **grep -r /root.** With `--users off` cone's grep reads root's 0700 `/root`, and the row fails: `cone: grep -r homescoop-needle /root: rc=1` (1 !== 2).

The expected bytes are GNU grep 3.12 run on the host as a non-root user: an unreadable directory gives `grep: <dir>: Permission denied`, rc 2.

## cert/perl-regexp-edge.mjs: -P, egrep and fgrep edges (homescoop#1222; 2026-12-20)

This is cert-only coverage, so the published 3.12.0-8 passes the new rows, and so does 3.12.0-7. `perl-regexp-edge.mjs` and the other specs pass on the dev-pin slicc-kernel 1.205.7 with users enforce. Every expected stdout, stderr and rc is from native GNU grep 3.12 built with PCRE2 10.49 and no JIT, both from the recipe's pinned tarballs, as the package builds them.

On npm's 3.12.0-6 every row fails (each row was run with its assertions logged instead of thrown):

- **egrep and fgrep on stdin, with -f and -r.** 3.12.0-6 ran them as plain grep: `egrep 'x|q'` on stdin prints nothing with rc 1, `fgrep x.y` also matches `xzy`, `egrep -rn 'x|z' d` finds nothing, and none of them prints the obsolescence warning.
- **-P on UTF-8, -zP, and the backtracking limit.** Each is rc 2 with `grep: Perl matching not supported in a --disable-perl-regexp build`.
- **grep -V.** It has no `grep -P uses PCRE2 10.49 2026-09-28` line.

The `LC_ALL=C.UTF-8` and `LC_ALL=C` rows run the same pattern and expect different output (`wör` and 3, then `wor` and 2). A grep that ignored the locale would fail one of each pair.

## 3.12.0-9: PCRE2 10.50 (2026-12-22)

3.12.0-9 links PCRE2 10.50 instead of 10.49; grep itself stays 3.12. On the published 3.12.0-8, `cert/perl-regexp-edge.mjs` fails in its last row, because `grep -V` ends with `grep -P uses PCRE2 10.49 2026-09-28`. Its other rows, and the other specs, pass on both: no -P result they check changed.

The row takes any date after the version, so a PCRE2 bump has to change the version only.

## 3.12.0-10: a current Emscripten and libc (2026-12-23)

grep and its PCRE2 are built with Emscripten 6.0.9 and its libc, through `scripts/emscripten-6-env.sh`. The `cert` job runs `libc.mjs` on the published 3.12.0-9, which fails with `musl-qsort: FAIL bin/grep.wasm: … current qsort 0 time(s), want 1`. The spec's other rows pass there: they cover the new libc.
