# Negative proof (util-linux)

**Date:** 2026-10-16, slicc-kernel 1.102.6 `--users enforce`.

- `prove-negative.mjs --package util-linux --spec users.mjs --users enforce`
  → FAIL (`WebAssembly.compile(): BufferSource argument is empty`; all six
  `bin/*.wasm` emptied).
- `@ai-ecoverse/wasm-util-linux@2.42.4-1` (no slicc credentials) passes
  users.mjs on 1.102.6 as well: the kernel refuses the opens itself. The spec
  guards the behaviour; host-run's `check-slicc-cred.mjs` guards the link.
  2.42.4-1 fails glue-by-path (0644 `bin/colrm`, `EACCES`).

## 2.42.4-4: the inherited-ignore and flock shims (homescoop#973, #947; 2026-10-17)

2.42.4-4 links the updated `shims/slicc` (#960). A `constructor(101)` in `slicc_signals.c` seeds `SIG_IGN` for each signal the kernel's `sliccKernel.sigInherited()` reports; on a kernel without the hook it changes nothing. A strong `flock()` in `slicc_libc_gaps.c` goes through the `env.__syscall_flock` import, which answers 0 without the kernel half (slicc-kernel#967 and #968). The built wasm now imports `env.slicc_sig_inherited_js`, and `env.__syscall_flock` where the program calls `flock`. The published 2.42.4-3 imports neither, so on a hooked kernel it can't see an inherited ignore, and its `flock` never conflicts. The program code is unchanged, and the specs pass on 2.42.4-3 as well. The build also gets #908's prefix maps and DWARF strip.

## 2.42.4-5: flock (homescoop#977; 2026-10-20)

- **2.42.4-4** has no `flock` command, so `cert/flock.mjs` can't run any of its rows.
- **While developing the patch:** with `gettime_monotonic()` (`CLOCK_MONOTONIC_RAW`, which fails under Emscripten), the `-w` deadline never passed. `flock -w 1` then got the lock at about 2 s, after the holder ended, with rc 0, and the spec failed. The patch uses `clock_gettime(CLOCK_MONOTONIC)`.
- **This build on slicc-kernel 1.102.6** fails 5 of 12 assertions, starting with `flock -n` getting a held lock, because that kernel has no flock table. On 1.132.1 it passes along with checklist.mjs and users.mjs, under users enforce.

## 2.42.4-6: shim drift (homescoop#1491; 2026-10-21)

2.42.4-6 links the updated `shims/slicc`: a failed posix_spawn `open()` file action returns its errno (#1302), an empty `envp` stays empty, getaddrinfo reads `/etc/hosts` first (#580), `slicc-env.js` builds the environment from the kernel's values only, and on kernels that don't answer uname(2) the node name comes from `/etc/hostname`, `HOSTNAME`, then `slicc`. On #1491, npm-parity found that the build differs from the published 2.42.4-5 in `bin/colrm`, `bin/colrm.wasm`, `bin/column`, `bin/column.wasm`, `bin/flock` and more, so this is a packaging bump. The package's own code is unchanged. The behaviour tests are `shims/slicc/test`'s spawn, resolve and uname tests.

## 2.42.4-7: flock -F, flock --verbose, program-source notices (homescoop#1465, #1500, #1466; 2026-10-21)

Run on slicc-kernel 1.132.1 `--users enforce`, against the published `@ai-ecoverse/wasm-util-linux@2.42.4-6` (npm latest):

- `run.mjs --package util-linux --tarball wasm-util-linux-2.42.4-6.tgz --spec flock.mjs` → FAIL, 6 of 21 assertions. `flock -F /tmp/l bash -c 'exit 7'` is rc 69 (`flock: failed to execute bash: Exec format error`), `flock -F /tmp/l -c 'echo f'` is rc 69 with no output, the `flock -F -x /tmp/l sleep 3` holder fails at once so `flock -n` gets the lock (rc 0, not 1), and `flock --verbose` reports `0.000000` seconds after a wait of about 2.5 s (#1465, #1468, #1500).
- `--spec licence.mjs` → FAIL: `THIRD-PARTY-NOTICES.md` lacks `sys-utils/flock.c`, `Copyright 2003-2005 H. Peter Anvin - All Rights Reserved`, the MIT permission sentence, and the getopt.c, column.c, rev.c, colrm.c and look.c holder lines (#1466, #1469).
- The 2.42.4-7 build passes all four specs (checklist, flock, licence, users) on the same kernel; `--verbose` reported a 2.54 s wait.

## 2.42.4-8: shim drift, posix_spawn marks dup'd stdio slots (homescoop#2369; 2026-12-04)

2.42.4-8 links the updated `shims/slicc/slicc_spawn.c`. After the `[target, source]` pairs for fds above 2, `posix_spawn` now sends one pair `[n, source]` for each stdio slot whose last file action is a dup2, so the kernel can tell `adddup2(n, n)` from an untouched close-on-exec fd (slicc-kernel#2460 reads it). The stdio array is unchanged, and older kernels skip the pairs. On #2371, npm-parity found that the build differs from the published 2.42.4-7 in `bin/flock.wasm`, so this is a packaging bump. The package's own code is unchanged. The behaviour tests are `shims/slicc/test/spawn.test.mjs`'s close-on-exec cases, which fail with the old shim.

## Cert coverage: flock idioms, flock under users enforce, hexdump.c's notice (homescoop#1467; 2026-12-21)

No release: `cert/flock-fd.mjs` and `cert/flock-users.mjs` are new, and `cert/licence.mjs` also wants `text-utils/hexdump.c` and `Copyright (c) 1989 The Regents of the University of California.`. The published `@ai-ecoverse/wasm-util-linux@2.42.4-8` (tarball sha256 `478505df69038842d0e5b36a873457228fe5a6f458814d5892dc15190a06af50`) passes all six specs on slicc-kernel 1.132.1 `--users enforce` (`cert-run: PASS util-linux pass`), so these rows add coverage and pin what it does. Each run below used `run.mjs` on the same kernel, with every assertion of the three specs collected instead of stopping at the first.

- **2.42.4-4** (sha256 `c0c1057d1299d7260e68a8d3676c7b0d64176ca503346a072ad5449f838f6baa`) has no `flock`: flock-fd.mjs fails 28 assertions and flock-users.mjs 31, starting with `bash: line 1: flock: command not found` (rc 127) in the subshell idiom. licence.mjs fails too (none of the program-source notices).
- **2.42.4-5** (sha256 `07048a856093904997044ccd60ee93c5b06c869e91cf01c51ac72eff77d42c99`) and **2.42.4-6** (sha256 `3b5dcfd02998769fa8880b796d9a2211990bea13b6cf89f0a18307b03346727c`) fail every `-F` row (#1465): `flock -F c.lock no-such-command-x` says `flock: failed to execute no-such-command-x: Exec format error`, `echo abc | flock -F f.lock rev` prints nothing, and as cone `flock -F sync/f.lock id -u` and `… cat sec` are rc 69 `flock: failed to execute id: Exec format error`, as is root's `flock -F … cat sec`. flock-fd.mjs fails 2 assertions and flock-users.mjs 6; the other rows pass. licence.mjs fails: their `THIRD-PARTY-NOTICES.md` has no `text-utils/hexdump.c` and none of the other program-source notices (#1466).
- **2.42.4-8 with `--users off`** passes flock-fd.mjs and fails 15 assertions of flock-users.mjs: cone's `( flock -n 9 … ) 9>pub` prints `locked for writing` and truncates root's 0644 file to 0 bytes, `flock -n sec -c 'echo ran'` is rc 0 and prints `ran`, a new lock file in root's 0755 directory is rc 0, `flock -F sync/f.lock cat sec` and `flock sync/f.lock cat sec` print `secret`, and `sync/f.lock` belongs to root.
- **2.42.4-8 on slicc-kernel 1.102.6** (sha256 `12a8817ee52254a45cb16fa7480f1f0728dc0c4c3a0a7707e895505f9f08b1d9`), which has no flock table, fails every conflict row, 9 assertions of flock-fd.mjs and the cross-user row of flock-users.mjs:
  - the second `( flock -n 9 || exit 1; echo second ) 9>fd.lock` prints `second` (rc 0) while the first holds the lock;
  - after `exec 9>u.lock; flock -n 9`, another `flock -n u.lock true` is rc 0;
  - `flock -n -x s.lock true` is rc 0 under two `-s` locks, and `-n -E 3` too;
  - without `-o`, the background child does not hold the lock (`no -o after 0`);
  - after `kill -9` of flock, `flock -n k.lock true` is rc 0 while its child runs;
  - `flock -n 77` on a closed fd is rc 0 with no message;
  - `flock --verbose -n` on a held lock gets it and prints `getting lock took 0.000005 seconds`;
  - no lock held by root or cone conflicts for the other.
- The rows that pass on every published version with a `flock` (rc 66 for a lock file in a missing directory, rc 69 for a missing command without `-F`, rc 64, stdin without `-F`, the `--verbose` lines on a free lock) fail on 2.42.4-4 only.

## 2.42.4-9: a current Emscripten and libc (2026-12-23)

util-linux is built with Emscripten 6.0.9 and its libc, through `scripts/emscripten-6-env.sh`. The `cert` job runs `libc.mjs` on the published 2.42.4-8, which fails with `musl-qsort: FAIL bin/column.wasm: … current qsort 0 time(s), want 1`. The spec's other rows pass there: they cover the new libc.
