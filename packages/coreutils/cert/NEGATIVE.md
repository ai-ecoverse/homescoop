# Negative proof (coreutils)

**Date:** 2026-10-07


## Users: 9.12.0-4 (H1, homescoop#207)

`cert/users.mjs` on the published 9.12.0-4, slicc-kernel 1.44.0 Node entry. Everyone is uid 1000, and no name resolves: `getpwuid` was Emscripten's stub, because build-gnu-cli.sh linked no `--wrap`. Root's lines:

```text
+   'uid=1000 gid=1000 groups=1000',
+   '1000',
+   '1000',
+   '1000',
-   'uid=0(root) gid=0(root) groups=0(root)',
-   '0',
-   'root',
-   'root',
```

whoami: "cannot find name for user ID 1000". An intermediate H1 build without `setgrent/getgrent` and `ac_cv_func_getgroups_works=yes` showed `groups=1000(cone)` without `users`, and `id -G cone` failed with "I/O error".

## Empty wasm (spec not vacuous)

`node scripts/browser-cert/prove-negative.mjs --package coreutils --tarball <good.tgz>`  
→ FAIL (empty `.wasm` / non-zero status on pipe or env cases).

## Patch reverted (gnulib-emscripten-locale.patch)

Remove `packages/coreutils/gnulib-emscripten-locale.patch` and run
`bash scripts/host-run.sh coreutils` (2026-10-07).

**Result:** compile fails:

```text
lib/getlocalename_l-unsafe.c:669:3: error: "Please port gnulib getlocalename_l-unsafe.c to your platform! Report this to bug-gnulib."
gmake[2]: *** [Makefile:16266: lib/libcoreutils_a-getlocalename_l-unsafe.o] Error 1
```

**Good tarball:** `@ai-ecoverse/wasm-coreutils@9.12.0-2` — `cert/checklist.mjs` passes
(pipes, env, nice, nohup, `LC_ALL=C sort`).

## timeout-slicc.patch (9.12.0-4, homescoop#88)

Without the patch, `timeout` is either not built (stock configure: the
emsdk `sigsuspend` link probe fails, so `timeout` is not in
`optional_bin_progs`) or, with `ac_cv_func_sigsuspend=yes`, built on
`fork()`, which the slicc `cli` profile does not provide (Emscripten's stub
fails), so every case in `cert/timeout-hostname.mjs` fails: the binary is
absent from `coreutils --help` and `slicc.commands`, or `timeout` exits 125
with "fork system call failed".

## 9.12.0-6: negative 9.12.0-5 (homescoop#324)

`rdev.mjs` against the published 9.12.0-5 on slicc-kernel 1.77.0's Node entry, 2026-10-14: FAIL, `stat %t:%T: /dev/null character special file 0:0` (expected 1:3). The kernel's `st_rdev` is right; Emscripten's `statx()` fallback dropped it.

`glue-mode.mjs` against 9.12.0-5 on slicc-kernel 1.88.0 (users enforce), 2026-10-15: FAIL: `bin/coreutils` is 644 in the tarball, and running it by path as cone gives `bash: line 1: …/bin/coreutils: Permission denied`, rc 126.

`linkat.mjs` against 9.12.0-5, 2026-10-15: FAIL at its first assertion, `coreutils.wasm imports env.__syscall_linkat`. -5 has no such import (Emscripten's weak C stub answers EMLINK inside the wasm), so even slicc-kernel 1.90.0 can't link for it.

## 9.12.0-7: negative 9.12.0-6 (uname import, emsdk paths)

`uname.mjs` on published 9.12.0-6: coreutils.wasm has no `env.__syscall_uname` import (Emscripten's weak C stub answers inside the wasm, so no kernel can), and its debug strings name `/home/runner/.cache/emsdk/0.4.0/install/...`.

## uname.mjs's Linux branch (homescoop#425)

Until 2026-10-16 the cert kernel was 1.88.0, which doesn't answer `env.__syscall_uname`, so CI only ran the fallback branch. The cert kernel is now 1.100.4 (slicc-kernel answers the import from 1.98.0 on, #701), and the spec reads the kernel version from `/proc/version`: on a kernel >= 1.98.0 it requires the Linux branch. Runs of `run.mjs --spec uname.mjs`, 2026-10-16:

- published 9.12.0-7 on 1.100.4 and on 1.98.0: pass, `Linux slicc 6.0.0-slicc #1 SMP PREEMPT_DYNAMIC wasm32 Emscripten`. On 1.88.0 it takes the fallback branch and passes, `Emscripten emscripten 4.0.23 #1 wasm32 Emscripten`.
- published 9.12.0-6 on 1.100.4: FAIL at the first assertion, `coreutils.wasm does not import env.__syscall_uname, so no kernel can answer uname()`. With the three tarball checks switched off, the run still fails: `uname -s is Emscripten on slicc-kernel 1.100.4, which answers env.__syscall_uname (>= 1.98.0): Emscripten`.

## 9.12.0-8: 40 symlink follows (homescoop#461, 2026-10-16)

`symloop.mjs` against the published 9.12.0-7 (slicc-kernel 1.100.4, users enforce): FAIL at 40 follows, with `cat: /tmp/c40/l0: Symbolic link loop`, rc 1. The 39-link chain passes. Emscripten's `FS.lookupPath` ran 40 passes, and the first follows no link, so the 40th follow was already `ELOOP`. 9.12.0-8 is built with `scripts/emsdk-patches/libfs-symloop.patch` (41 passes; the glue has `nlinks <= 40`), and all ten specs pass on it, symloop.mjs included.

## 9.12.0-10: no DWARF, no build paths (homescoop#908; 2026-10-17)

`node scripts/check-no-debug.mjs coreutils` (host-run's #908 check) fails on the published 9.12.0-9: 1 file(s) ship 4,396,207 bytes of DWARF.

The published 9.12.0-9 also has 1 occurrence(s) of the CI build directory `/tmp/homescoop-work` in bin/coreutils.wasm (`__FILE__` strings and DWARF), so the bytes depend on where it was built.

9.12.0-10 is built with `-ffile-prefix-map` (the checkout as `/src`, WORK as `/build`, PREFIX as `/prefix`), and host-run strips every wasm module, archive and object with `llvm-objcopy --strip-debug`. The name section stays, and check-no-debug asserts that no other section is lost. The package code is unchanged, so its specs pass on 9.12.0-9 too; the negative is the #908 check.

## 9.12.0-11: posix_spawnp searches PATH (slicc-kernel#1165)

- **9.12.0-10 (the published tgz):** `cert/spawnp-path.mjs` fails its first row. `timeout 5 hs1165script` with the script first on PATH is rc 127, `timeout: failed to run command 'hs1165script': No such file or directory`. The cause is the shim's `posix_spawnp`, which was `posix_spawn`: the bare name reached the kernel, whose `proc-spawn` resolves a bare name in its catalog only. On the cert kernel the other rows pass on both versions.
- **9.12.0-11 as built:** all six rows pass (the PATH script, found past a directory of the same name earlier on PATH, `./rel/script`, the catalog `seq`, 126 for a mode-644 script, 126 for a name only a directory matches, 127 for a missing name).
- **9.12.0-11's first cut (ba20f6b9, built with `scripts/host-run.sh coreutils`):** fails the first row, `timeout 5 hs1165script rc=126 stderr=timeout: failed to run command ‘hs1165script’: Permission denied`. It spawned the first candidate that passed `access(X_OK)`, and `dbin/hs1165script` (a directory ahead of the script on PATH) passes it; the search stopped there (Codex P2 on #1264). The fix skips a candidate that isn't a regular file or isn't executable, and one whose spawn is EACCES/ENOENT/ENOTDIR, as execvp does.

## 9.12.0-11: env -i keeps Emscripten's defaults, and date ignores TZ (homescoop#612, #535)

`cert/env-tz.mjs` (`--soft`) against the published 9.12.0-11 (slicc-kernel 1.100.4, users enforce, 2026-10-20) fails 20 of its 38 assertions, for example:

```text
AssertionError [ERR_ASSERTION]: env -i FOO=1 env adds Emscripten's default USER=web_user (homescoop#612): ["USER=web_user","LOGNAME=web_user","PATH=/","PWD=/","HOME=/home/web_user","LANG=en_US.UTF-8","_=env","FOO=1","HOSTNAME=slicc"]
```

The time rows fail the same way: Emscripten's `tzset` and `localtime` read the browser's time zone and ignore `TZ`, so on a host at UTC+1 `date -u -d @0` printed `01:00:00 UTC+0100`. 9.12.0-12 passes it, and every other spec.

- **Fixes:** `slicc-env.js` builds the environment only from what the kernel passes. `slicc_tz.c` reads `TZ` on each call: POSIX rules in C, IANA names through `Intl`.
- **Where:** both are linked only into coreutils (`scripts/build-gnu-cli.sh` takes a recipe's `slicc-*.js` and `slicc_*.c`).
- **Left:** `HOSTNAME=slicc` that `env -i` still shows comes from the kernel's process environment.

## 9.12.0-13: shim drift (homescoop#1491; 2026-10-20)

9.12.0-13 links the updated `shims/slicc`: a failed posix_spawn `open()` file action returns its errno (#1302), an empty `envp` stays empty, getaddrinfo reads `/etc/hosts` first (#580), `slicc-env.js` builds the environment from the kernel's values only, and on kernels that don't answer uname(2) the node name comes from `/etc/hostname`, `HOSTNAME`, then `slicc`. On #1491, npm-parity found that the build differs from the published 9.12.0-12 in `THIRD-PARTY-NOTICES.md`, `bin/coreutils` and `bin/coreutils.wasm`, so this is a packaging bump. The package's own code is unchanged. `THIRD-PARTY-NOTICES.md` also gains the slicc-shims section that every wasm linking the shims now carries (homescoop#1388). The behaviour tests are `shims/slicc/test`'s spawn, resolve and uname tests.

## 9.12.0-14: %Z names, nice, env -i (homescoop#1417, #863; 2026-10-21)

`cert/nice.mjs`, `cert/env-i.mjs` and `cert/env-tz.mjs` (`--soft`, slicc-kernel 1.100.4, users enforce) against the published tarballs:

- **9.12.0-13 (npm latest):** `nice.mjs` fails 33 of its 36 assertions. Every niceness is 20 (`nice`, `nice -n 5 nice` and `nice nice` all print `20`), and every `nice -n`, `0` included, warns `nice: cannot set niceness: Operation not permitted`, as root and as cone: Emscripten's `__syscall_getpriority` stub answers 0, which musl reads as 20, and its `__syscall_setpriority` stub is EPERM. `env-tz.mjs` fails 16 of 94: `TZ=Asia/Tokyo date -d @0 '+%Z %z'` is `+09 +0900`, London in winter `UTC +0000`, Sydney `+10 +1000`, Dubai `GST +0400`, Abidjan `UTC +0000`, Adak `HADT -0900`. `env-i.mjs` fails 6 of 44, all of them the `nice` rows (`env -i nice env` and `env -i nice true` warn `cannot set niceness`); the environment rows pass, since 9.12.0-12 already linked `slicc-env.js`.
- **9.12.0-11 (before #612):** `env-i.mjs` fails 32 of 44. `env -i env` lists `USER=web_user`, `LOGNAME=web_user`, `PATH=/`, `HOME=/home/web_user`, `PWD=/`, `LANG` and `_`, and `env -i nohup env` as cone is `nohup: failed to run command 'env': No such file or directory` (rc 127).
- **9.12.0-14 as built (`scripts/host-run.sh coreutils`):** every spec passes on 1.100.4 (users enforce), and `nice.mjs`, `env-i.mjs` and `env-tz.mjs` on 1.143.5 too, where the kernel no longer puts `HOSTNAME` into an empty environment.
- **Without `printenv-slicc-nice.patch`** (an earlier 9.12.0-14 build): `env-i.mjs` fails 4 rows, `env -i FOO=1 nice env` prints `FOO=1`, `HOSTNAME=slicc` and `SLICC_NICE=10`.

The `%Z` table was checked against the tz database (macOS `date`, TZ set) for every zone `Intl.supportedValuesOf('timeZone')` lists, four times a year from 2011 to 2024 (23,744 labels), and at six times from 1970 to 2008 (2,544): it never gives letters where tzdata has a number or other letters. Grok's review of #1623 found that the first cut did (Europe/Kaliningrad 2011–2014 was `EEST`, tzdata `+03`; Asia/Famagusta 2016–2017 the same; Tripoli, Gaza, Guam, Karachi and Windhoek before their current names), so the table now keys daylight names on DST and has start dates. Where it can't tell, it prints the number: 334 of the 2011–2024 labels and 115 of the older ones are numeric where tzdata has letters (Tripoli, Famagusta, Amman, Damascus, Istanbul, Moscow's +04 years and the like).

## 9.12.0-15: an unset TZ is UTC, named UTC (homescoop#1626; 2026-10-22)

`cert/env-tz.mjs` (`--soft`, slicc-kernel 1.100.4, users enforce) against the published 9.12.0-14, whose `slicc_tz.c` handed an unset `TZ` to Emscripten's `_tzset_js`/`_localtime_js`/`_mktime_js` (the browser's zone):

- **Browser at UTC** (Chrome run with `TZ=UTC`, as on CI): 3 of the 5 `env -u TZ` rows fail. `date -d @0` is `Thu Jan  1 00:00:00 UTC-0000 1970`, `+%Z%z` is `UTC-0000+0000`, `@1720000000 +%H%Z` is `09UTC-0000`; mktime and `touch -d` are right.
- **Browser at Europe/Berlin** (this Mac): all 5 fail. `date -d @0` is `01:00:00 UTC+0100`, `+%Z%z` `UTC+0100+0100`, `+%H%Z` `11UTC+0200`, `date -d '1970-01-02 00:00' +%s` is `82800` (86400), and `touch -d '2026-01-15 10:00'` reads back `09:00` in UTC0.
- **9.12.0-15 as built** (`scripts/host-run.sh coreutils`, package.tgz sha256 `da7f9523…1c63`): the full checklist passes with Chrome's zone at Europe/Berlin, and `env-tz.mjs` with it at UTC and at America/New_York.

## 9.12.0-16: shim drift, posix_spawn marks dup'd stdio slots (homescoop#2369; 2026-12-04)

9.12.0-16 links the updated `shims/slicc/slicc_spawn.c`. After the `[target, source]` pairs for fds above 2, `posix_spawn` now sends one pair `[n, source]` for each stdio slot whose last file action is a dup2, so the kernel can tell `adddup2(n, n)` from an untouched close-on-exec fd (slicc-kernel#2460 reads it). The stdio array is unchanged, and older kernels skip the pairs. On #2371, npm-parity found that the build differs from the published 9.12.0-15 in `bin/coreutils.wasm`, so this is a packaging bump. The package's own code is unchanged. The behaviour tests are `shims/slicc/test/spawn.test.mjs`'s close-on-exec cases, which fail with the old shim.

## 9.12.0-17: chcon and runcon, the options the wasm build can't run, and `[` (homescoop#2430; 2026-12-07)

The specs ran on slicc-kernel's Node entry (`createNodeKernel`, users enforce, in-memory root) through a throwaway ctx with `run`, `assert`, `installed` and `npmName`, on the cert kernel 1.100.4 and on 1.203.20. `9.12.0-17` here is the published 9.12.0-16 tarball with this change's package.json: the bump changes nothing else, and CI's cert job runs the real build in Chrome.

- **`commands.mjs` on the published 9.12.0-16:** FAIL, 3 of 13 assertions, on both kernels. `slicc.commands has no chcon` and `has no runcon`, and the entries coreutils `--help` doesn't list are `['chcon', 'runcon']`. The `[` rows pass, since that fix is the kernel's.
- **`commands.mjs` on 9.12.0-17:** passes on both kernels: 104 commands, every argv0 is listed, and `[` runs by name, by path and through `env`.
- **`commands.mjs` on slicc-kernel 1.78.0** (before slicc-kernel#530's fix in 1.88.0): the `[` rows fail with rc 127 (`[: command not found`, `/usr/bin/[: No such file or directory`), so the spec isn't vacuous. This is the failure the removed `[` entry in `known-limits.json` covered with `"kernel": "*"`.
- **`limits.mjs`** passes on 9.12.0-16 and on 9.12.0-17: the published binary already behaves as documented.
  - With origin/main's `known-limits.json`, which has no `limits.mjs` entries, it fails at its first assertion: the file documents exactly the options limits.mjs runs, and it got `[]`.
  - With the split case changed to another message and the mv rc to 0, it fails exactly those two assertions.
- **`scripts/test/known-limits.test.mjs`** against origin/main's `scripts/browser-cert/known-limits.json`: 3 of its 4 tests fail. `[` rc 127 is still a known limit on 1.88.0–1.203.20, there are no `limits.mjs` entries, and nothing excuses `commands.mjs` on 9.12.0-16.

Why split and sort say `Function not implemented`: the published `coreutils.wasm` has gnulib's `rpl_posix_spawn`, `rpl_posix_spawnp` and `_gl_posix_spawn_internal`, which fork. homescoop#2433 has the details and a likely fix.

## 9.12.0-18: split --filter and sort --compress-program spawn through slicc (homescoop#2433; 2026-12-07)

**The build.** `scripts/host-run.sh coreutils` on this change, from origin/main 0b12a890. The specs ran on slicc-kernel's Node entry (`createNodeKernel`, users enforce) through a throwaway ctx with `run`, `assert`, `addUser`, `installed` and `npmName`, on the cert kernel 1.100.4 and on 1.204.0, with wasm-bash 5.3.0-12, wasm-mount 1.0.0-1 and wasm-gzip 1.15.0-6 installed. CI's cert job runs them in Chrome.
- **What configure says.** It finds posix_spawn (`ac_cv_func_posix_spawn=yes`, the link probe), so the three presets in build-gnu-cli.sh's coreutils case are enough: `gl_cv_func_posix_spawn_works`, `gl_cv_func_posix_spawn_secure_exec` and `gl_cv_func_posix_spawnp_secure_exec` are `yes`. `REPLACE_POSIX_SPAWN` stays 0, and lib/spawn.h has `# if 0` around `#define posix_spawn rpl_posix_spawn` and `#define posix_spawnp rpl_posix_spawnp`.
- **What the wasm has.** `llvm-nm` on the published 9.12.0-17's `bin/coreutils.wasm` lists `rpl_posix_spawn`, `rpl_posix_spawnp`, `_gl_posix_spawn_internal`, `_gl_posix_spawn_file_actions_realloc`, `rpl_posix_spawn_file_actions_{init,addclose,adddup2,destroy}` and `rpl_posix_spawnattr_{init,setflags,setsigdefault,destroy}`. 9.12.0-18's lists none of them. It has Emscripten's musl `posix_spawn_file_actions_*` and `posix_spawnattr_*`, and slicc_spawn.c's `posix_spawn` and `posix_spawnp`.
- **timeout.** timeout-slicc.patch's `#undef posix_spawnp` is gone. spawn.h no longer maps the name, so the `#undef` did nothing. `timeout-hostname.mjs`, `spawnp-path.mjs` and `env-i.mjs` pass.

**limits.mjs.**
- **On the published 9.12.0-17:** FAIL, on both kernels. With `--soft` it fails 16 assertions, every one in the rows tagged homescoop#2433; the mv --exchange row passes. The first is `split --filter=CMD exits 0 (homescoop#2433): split -l 5 --filter='cat > $FILE' in: rc=1`, with `split: failed to run command: "/bin/sh -c cat > $FILE": Function not implemented`. Both sort rows print `sort: could not run compress program 'gzip': Function not implemented` (`'./gz'` for the wrapper), and the wrapper writes no log. `--compress-program=cat` exits 0.
- **On 9.12.0-18 as built:** passes on both kernels. So do the other 14 specs.
- **With origin/main's known-limits.json** (which still documents split and sort as limits): it fails at its first assertion, since the file names `split --filter=CMD` and `sort --compress-program=PROG` as limits too.
- **scripts/test/known-limits.test.mjs against origin/main's known-limits.json:** 2 of its 5 tests fail. The file still documents split and sort as option limits, and nothing excuses limits.mjs's split and sort rows on 9.12.0-17.

**What #2433 asked to check.**
- **split's pipe.** The file actions close the earlier filters' pipes and the new pipe's write end, then dup2 the read end onto fd 0. slicc_spawn.c sends them to the kernel as stdio `[read end, 1, 2]`, with close pairs for the rest. CMD reads the pipe while split writes it, and sees its end when split closes it. `split -n r/3 --filter='wc -l > $FILE'` on 30,000 lines has three filters running at once: each counts 10,000. On 100,000 lines it took 0.2 s.
- **sort's pipe_child, both ways.** Compressing, PROG's stdin is the pipe and its stdout the temp file. Reading back, `PROG -d` gets the temp file on stdin and the pipe on stdout. With a `#!/bin/sh` wrapper that logs and execs gzip, 2,000 lines at `-S 1` ran PROG 59 times and PROG -d 59 times, and the output matches a plain sort byte for byte. 5,000 lines through gzip took 1.6 s on 1.100.4.
- **The attributes slicc_spawn.c ignores.** sort's `POSIX_SPAWN_USEVFORK` changes nothing. split's `POSIX_SPAWN_SETSIGDEF` for SIGPIPE isn't applied: split ignores SIGPIPE, and the kernel's child inherits that, so `split --filter='cat /proc/self/status > $FILE'` shows `SigIgn: 0000000000001000`. On Linux it would be 0. A wasm program in CMD still dies of SIGPIPE on a pipe whose reader has gone: in `--filter='{ yes; echo $? >&2; } | head -c 3 > $FILE'`, yes ends with 141. Nothing hangs and no data is lost. The package README lists the difference.

## 9.12.0-19: an unset TZ reads /etc/localtime (homescoop#1993; 2026-12-18)

**Why 9.12.0-18 ignores it.** coreutils.wasm links Emscripten's libc, a musl without musl's `__tz.c`: Emscripten answers `tzset`, `localtime_r` and `mktime` from the browser (`_tzset_js`, `_localtime_js`, `_mktime_js`). `packages/coreutils/slicc_tz.c` replaces all three (POSIX rules in C, IANA names through `Intl`), and since 9.12.0-15 it sent an unset `TZ` down the `TZ=` branch: UTC, without looking at `/etc/localtime`. musl's `__tz.c` (the wasix interpreters) and glibc read `/etc/localtime` there. The fix is in `slicc_tz.c`'s `load()`: with `TZ` unset it reads `/etc/localtime` as a TZif file (its transitions, then the POSIX `TZ` footer for later times, as RFC 8536 says), and falls back to UTC when the file is missing or isn't TZif. `TZ=:/path` and `TZ=/path` read that file, as with glibc. `TZ=` stays UTC, and a set `TZ` keeps its path.

**The specs.** They ran on slicc-kernel's Node entry (`createNodeKernel`, users enforce, in-memory root) through a throwaway ctx with `run`, `assert` (soft), `addUser`, `installed` and `npmName`, on the cert kernel 1.100.4 and on 1.205.3, with wasm-bash 5.3.0-12, wasm-mount 1.0.0-1, wasm-gzip 1.15.0-6 and tzdata 2026.6.0-1 installed. CI's cert job runs them in Chrome.
- **`localtime.mjs` on the published 9.12.0-18:** FAIL, 13 of its 48 assertions, on both kernels. With `/etc/localtime` linked to Europe/Dublin, `env -u TZ date -d @1784116800` is `Wed Jul 15 12:00:00 UTC 2026` (`13:00:00 IST`), @1768478400 is `12:00 UTC +0000` (`GMT`), @0 `00:00 UTC +0000` (`01:00 IST +0100`), @-2500000000 `1890 UTC +00:00:00` (`DMT -00:25:21`), `date -d '2026-07-15 13:00' +%s` is 1784120400 (1784116800), touch -d reads back 1784109600 (1784106000), the DST gap `2026-03-29 01:30` is a valid date (rc 0), `TZ=:/etc/localtime` and `TZ=/usr/share/zoneinfo/America/New_York` are `12UTC`, and a link to New York or a copy of Sydney is `12 UTC +0000`. The `TZ=`, missing-file and no-/etc/localtime rows pass, since they are UTC on both.
- **`env-tz.mjs`, `nice.mjs` and `spawnp-path.mjs` (the #1268 rows) on 9.12.0-18:** pass, 145, 39 and 47 assertions on 1.100.4 (46 on 1.205.3). They are coverage for what the earlier fixes do.
- **`spawnp-path.mjs`'s cwd row:** without an empty PATH entry, `timeout 5 hs1165here` from a directory that holds it runs it on 1.100.4 (rc 0), where execvp gives 127. That's homescoop#1362, slicc-kernel's bare-name lookup, fixed in slicc-kernel 1.136.1: on 1.205.3 it is 127. The row expects either by the kernel version in /proc/version, and the empty-entry rows put a same-named script after the cwd on PATH, so they hold on 1.100.4 too.

**The C code.** `slicc_tz.c`, compiled natively with its Emscripten names mapped to the host's, ASan and UBSan on: for 33 zones (Dublin, Sydney, Nuuk, Chatham, Troll, Apia, Kathmandu, Lord Howe, Gaza and the like), `localtime_r` of the tzdata package's slim files through `TZ=:/path` matches macOS's own `localtime_r` (tzdata 2026f) every 13 days from 1900 to 2100 and every 30 minutes from 2024 to 2027, and `mktime` matches at noon on the 15th of each month. Dublin differs only in `tm_isdst`, since the package is built from the main data (negative DST: winter GMT is the DST type) and macOS ships the rearguard form. Nuuk and Scoresbysund differ after 2037, where macOS's libc can't read the footer's `/-1` rule time and drops DST. An unset `TZ` matches macOS's `/etc/localtime`. A v1-only file reads, and every prefix of Dublin's file and 400 files with random bytes changed load or fall back to UTC without a sanitizer report.

## 9.12.0-20: tee -p keeps everything; chmod respects the umask; a current Emscripten and libc (2026-12-23)

`{ echo a; sleep 0.5; echo b; } | tee -p x | cat` on the published 9.12.0-19 prints only `a`, and `x` has only `a`. tee stops with `Assertion failed: 0 < ret, at: src/iopoll.c,127`: it waits with `select()` and no timeout, and that returned 0 at once. The `cert` job runs `waits.mjs` on 9.12.0-19 (`negatives` in `meta.json`).

`umask 077; chmod 600 a; chmod +rx a` on 9.12.0-19 makes `a` 755; it is 700 now, as on Linux. chmod and mkdir ask for the umask, and Emscripten 4.0.23's libc always answered 022, whatever the shell had set. The `cert` job runs `umask.mjs` on 9.12.0-19 too.

coreutils is built with Emscripten 6.0.9 and its libc, through `scripts/emscripten-6-env.sh`, with the `select()` and `pause()` in `shims/slicc/em6/`. `slicc_tz.c` declares `_gmtime_js` with the result it has in that libc, so `date -d @8640000000001`, a time that JavaScript has no date for, is `out of range` with rc 1. 9.12.0-19 prints `1900-01-00` with rc 0 (`date-range.mjs`, run on it by the `cert` job).

`meta.json` runs 15 of the 19 specs on slicc-kernel 1.44.0 too, the oldest one the package allows. The other four (`commands`, `limits`, `spawnp-path`, `users`) need a newer kernel and fail there with 9.12.0-19 as well. `tail -f` doesn't show new lines there, in 9.12.0-19 neither, so `waits.mjs` expects only the first line before 1.100.4.

## 9.13.0-1: coreutils 9.13 (2026-12-24)

`cert/changes.mjs` fails on the published 9.12.0-20 at its first row, `timeout -q`: `invalid option -- 'q'` (`negatives` in `meta.json`, so the `cert` job runs it). The other rows that 9.12.0-20 fails: `cp -i` and `mv -i` with the answer no are rc 1, `env` in a pipe prints `A='b c'`, `coreutils echo hi` is a usage error, and `install` calls itself `ginstall`. The `install -m`, `chmod -R` and plain `timeout` rows pass on both.

`timeout-slicc.patch` is refreshed for 9.13. Its spawn path prints three messages of its own, and they respect `-q` now as upstream's fork path does. With the 9.12 patch on 9.13, `timeout -q 1 no-such-command` still printed `failed to run command`.

`cert/commands.mjs` reads `coreutils --list`, which is new in 9.13. The heading and the line breaks of the list in `--help` changed, so the 9.12 spec found no list there.

`cert/closed-stdin.mjs` fails on the published 9.12.0-20 and slicc-kernel 1.222.6 at its first row (`negatives` in `meta.json`): `tac - <&-` never ends and is killed after 5 s with rc 137, and so is `sort -R -`. gnulib opened `/dev/urandom` for a random number and kept it open. With stdin closed it got descriptor 0, and `tac` read it as its input. `gnulib-emscripten-getrandom.patch` takes the bytes from `getentropy()`, which opens nothing. slicc-kernel 1.197.7 and older start the program with an empty stdin, so there the spec only checks that each command ends.

## cert/file-times.mjs: times of files opened through a folder (slicc-kernel#2904; 2026-12-24)

In slicc-kernel 1.197.8 to 1.222.5, a file opened relative to a folder lost the time set with `futimens()` when it was closed. `file-times.mjs` on the published package and the Node entry, with the package's glue: **FAIL** on 1.221.0 and 1.222.4 with `root: cp -p d/f o/ keeps the file's time`, pass on 1.222.6. With the kernel's own Emscripten runtime it passes on all three.

## 9.13.0-1: signals ignored in commands under timeout and split --filter (homescoop#2445; 2026-12-27)

`signals.mjs` on the published 9.12.0-20: FAIL. A command under `timeout` shows `SigIgn: 0000000000300000` (TTIN and TTOU), and CMD in `split --filter` `0000000000001000` (PIPE), on slicc-kernel 1.100.4, 1.222.6 and 1.225.2. The rows for signals that the caller ignores need a kernel that passes them on to these programs: 1.222.6 does, 1.100.4 doesn't. cert/meta.json's `negatives` runs it on CI.
