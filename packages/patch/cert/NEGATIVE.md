# Negative proof (patch)

**Date:** 2026-10-09
No patches. Not in `scripts/ci-certified.json`. Runs on slicc-kernel 1.26.6
(Node entry).

## Known-bad build: the published 2.8.0

2.8.0 applies patches correctly, but it ships homescoop's Apache-2.0 text as
LICENSE (the committed stub, #123). The checklist fails on the package's own
files:

```
LICENSE is not GPL-3: "                                 Apache License\n   …Version 2.0, January 2004\n"
```

## Spec non-vacuous

Every case compares the exit status, stdout and stderr exactly, including
the `.rej` contents and the `.orig` backup.

## 2.8.0-4: no DWARF, no build paths (homescoop#908; 2026-10-17)

`node scripts/check-no-debug.mjs patch` (host-run's #908 check) fails on the published 2.8.0-3: 1 file(s) ship 689,783 bytes of DWARF.

The published 2.8.0-3 also has 2 occurrence(s) of the CI build directory `/tmp/homescoop-work` in bin/patch.wasm (`__FILE__` strings and DWARF), so the bytes depend on where it was built.

2.8.0-4 is built with `-ffile-prefix-map` (the checkout as `/src`, WORK as `/build`, PREFIX as `/prefix`), and host-run strips every wasm module, archive and object with `llvm-objcopy --strip-debug`. The name section stays, and check-no-debug asserts that no other section is lost. The package code is unchanged, so its specs pass on 2.8.0-3 too; the negative is the #908 check.

## 2.8.0-5: shim drift (homescoop#1491; 2026-10-20)

2.8.0-5 links the updated `shims/slicc`: a failed posix_spawn `open()` file action returns its errno (#1302), an empty `envp` stays empty, getaddrinfo reads `/etc/hosts` first (#580), `slicc-env.js` builds the environment from the kernel's values only, and on kernels that don't answer uname(2) the node name comes from `/etc/hostname`, `HOSTNAME`, then `slicc`. On #1491, npm-parity found that the build differs from the published 2.8.0-4 in `THIRD-PARTY-NOTICES.md`, `bin/patch` and `bin/patch.wasm`, so this is a packaging bump. The package's own code is unchanged. `THIRD-PARTY-NOTICES.md` also gains the slicc-shims section that every wasm linking the shims now carries (homescoop#1388). The behaviour tests are `shims/slicc/test`'s spawn, resolve and uname tests.

## 2.8.0-6: shim drift, posix_spawn marks dup'd stdio slots (homescoop#2369; 2026-12-04)

2.8.0-6 links the updated `shims/slicc/slicc_spawn.c`. After the `[target, source]` pairs for fds above 2, `posix_spawn` now sends one pair `[n, source]` for each stdio slot whose last file action is a dup2, so the kernel can tell `adddup2(n, n)` from an untouched close-on-exec fd (slicc-kernel#2460 reads it). The stdio array is unchanged, and older kernels skip the pairs. On #2371, npm-parity found that the build differs from the published 2.8.0-5 in `bin/patch.wasm`, so this is a packaging bump. The package's own code is unchanged. The behaviour tests are `shims/slicc/test/spawn.test.mjs`'s close-on-exec cases, which fail with the old shim.

## cert/users.mjs: patch as a user (homescoop#1851, #1184; 2026-12-20)

This is cert-only coverage, so the published 2.8.0-6 passes the new rows. `checklist.mjs` and `users.mjs` pass on slicc-kernel 1.205.7 with users enforce. The cert kernel moves from 1.26.6 to 1.205.7, the dev pin, and `needsInstall` to wasm-bash 5.3.0-25 and wasm-coreutils 9.12.0-19 (npm latest, no dependencies). 1.26.6 predates users (>= 1.57.0), so `"users": "enforce"` checked nothing there, and `users.mjs` stops at its first line: `TypeError: Cannot read properties of undefined (reading 'add')`.

How each row fails:

- **patch -b and -R in ~ as cone.** One broken line that expects root's ids (`const ids = "0:0"`) fails with `644 1000:1000 src/f.txt\n644 1000:1000 src/f.txt.orig`. The files patch writes as cone are cone's.
- **Root's 0644 file in root's directory.** With `--users off` cone's patch rewrites it, and the row fails: `cone: patch on root's 0644 theirs/src/f.txt: rc=0 stdout=patching file src/f.txt` (0 !== 2). The file is then `one\nTWO\nthree\nfour\n`, owned by 1000:1000.
- **Root's 0600 patch file.** With `--users off` cone reads it: `patching file src/f.txt`, rc 0.
- **bob on cone's file (homescoop#1184's cross-user row).** The kernel gives cone and bob 0700 homes; with `--users off` the row that checks them fails, `'755 0:0 /home/cone\n755 0:0 /home/bob\n'` against `'700 1000:1000 /home/cone\n700 1001:1001 /home/bob\n'`. Without that row, under `users: "report"` (checks, refuses nothing), bob's `patch /home/cone/mine/src/f.txt fix.patch` rewrites cone's file: `rc=0 stdout=patching file /home/cone/mine/src/f.txt` (0 !== 2). Bob's `patch -p1 -i /home/cone/fix.patch` reads cone's patch file and only stops because bob has no `src/f.txt`: `rc=1 stdout=can't find file to patch at input line 3` (1 !== 2).

The expected bytes are from native GNU patch 2.8, built from the recipe's tarball and run as a non-root user. In a directory the user can't write, with a read-only file, it gives `File src/f.txt is read-only; trying to patch anyway` on stdout and `patch: **** Can't create temporary file src/f.txt.o<random> : Permission denied` on stderr, with rc 2, and the file is left as it was. A patch file the user can't read (mode 000) gives `patch: **** Can't open patch file ../locked.patch : Permission denied`, rc 2.

For bob, native GNU patch 2.8 behind a directory the user can't search (mode 000) gives, with an empty stdout and rc 2, `patch: **** Can't create temporary file <dir>/mine/src/f.txt.o<random> : Permission denied` for `patch <dir>/mine/src/f.txt fix.patch`, `patch: **** Can't change to directory <dir>/mine : Permission denied` for `-d`, and `patch: **** Can't open patch file <dir>/fix.patch : Permission denied` for `-i`; the file is left as it was. The bob rows pass on 2.8.0-6 and 2.8.0-5 (the kernel's Node entry, 1.205.7), as patch's own code is unchanged.

## 2.8.1-1: no files outside the working directory (2026-12-22)

GNU patch 2.8.1's NEWS: "Prevent creation of out-of-tree files (CVE-2026-115207)." `cert/checklist.mjs` runs `patch -p0 -t` in `/home/patch/work` on a patch that deletes `/home/patch/outside`, which doesn't exist.

- **2.8.0-6 from npm** fails: patch assumes `-R` and creates `/home/patch/outside`, rc 0. The `cert` job runs this row (`negatives` in `cert/meta.json`).
- **2.8.1** prints `Ignoring potentially dangerous file name /home/patch/outside`, skips the patch with rc 1 and creates nothing. Native GNU patch 2.8.1, built from the recipe's tarball, gives the same bytes. It also gives the bytes `cert/users.mjs` expects, as 2.8 did.

The version row now takes `patch --version` from the installed package's `homescoop.upstream`, so a version bump doesn't fail it.

## patch -o - writes to a pipe, from slicc-kernel 1.209.2 (homescoop#2841; 2026-12-22)

**On slicc-kernel before 1.209.2, `patch -o -` can't write to a pipe or a FIFO.** It prints `patch: **** write error : Invalid seek`, exits with 2, and the output is lost. A file or a terminal works, so `patch -o - f d > out` and `patch -o out f d` are ways around it. The package has no `engines.slicc-kernel` and gains none for this.

patch opens its `-o -` output for append. Before 1.209.2, an Emscripten program's `O_APPEND` write to a pipe or FIFO failed with ESPIPE (slicc-kernel#2770). patch is unchanged, so this is cert-only: the published 2.8.1-1 is certified as is.

The cert kernel moves from 1.205.7 to 1.209.2, and `cert/stdout.mjs` is new. `checklist.mjs` and `users.mjs` also still run on 1.205.7 (`extra_kernels`), because seven updates packages under tabs that still run an older kernel.

The negative is the kernel: `negatives` in `cert/meta.json` runs `stdout.mjs` with the published 2.8.0-6 on slicc-kernel 1.208.0, where it fails on its first row, `patch -o - f d | cat`, as root. It names 2.8.0-6 because a negative has to be older than the pull request's own version, which stays 2.8.1-1. Checked on the kernel's Node entry, users enforce:

| wasm-patch | slicc-kernel | `stdout.mjs` |
| --- | --- | --- |
| 2.8.0-6 and 2.8.1-1 | 1.208.0 | fails with that text |
| 2.8.1-1 | 1.205.7 and 1.209.1 | fails with that text |
| 2.8.0-6 and 2.8.1-1 | 1.209.2 | passes |

With 2.8.1-1 on 1.208.0, only the pipe and FIFO rows fail, for root and cone alike; the file and terminal rows pass. The spec also passes on native GNU patch 2.8.1, as one ordinary user.

## 2.8.1-2: a current Emscripten and libc (2026-12-23)

patch is built with Emscripten 6.0.9 and its libc, through `scripts/emscripten-6-env.sh`. The `cert` job runs `libc.mjs` on the published 2.8.1-1, which fails with `THIRD-PARTY-NOTICES.md names Emscripten 4.0.23, not 6.0.9`. The spec's other rows pass there: they cover the new libc.

Patch -T reads a header's date in TZ and -Z in UTC, through `shims/slicc/em6/slicc_tz.c`. The published 2.8.1-1 uses Emscripten's `localtime()`, which ignores `TZ` and takes the browser's time zone: `timezone.mjs` fails there with `TZ='Asia/Tokyo': …`, or already at `TZ='UTC'` in a browser with another time zone.
