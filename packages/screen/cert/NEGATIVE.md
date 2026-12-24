# Negative proof (screen)

**Date:** 2026-10-09
No patches before 5.0.4-1. Not in `scripts/ci-certified.json`. All runs are on slicc-kernel
1.26.6 (Node entry).

## One socket directory for everyone (published 5.0.1-9, users enforce)

`users.mjs` on slicc-kernel 1.69.0 with users `enforce` (Node entry, 2026-10-13). 5.0.1-9 predates the cred shim (#207) and the package sets `SCREENDIR=/tmp/screens` for every user. The first user to start screen creates `/tmp/screens` as its own, mode 700; any other user's `screen -dmS` then returns 0 but starts nothing:

```text
# scoop-a: screen -dmS scoopsess sleep 60; screen -ls
There is a screen on:
	1003.scoopsess	(Remote or dead)
1 Socket in /tmp/screens.
drwx------ 1 scoop-a scoop-a 4096 … /tmp/screens
# cone: screen -dmS conesess sleep 60; echo rc=$?; screen -ls
rc=0
No Sockets found in /tmp/screens.
```

The kernel's file permissions kept the sessions apart (cone cannot read scoop-a's directory), but only one user could use screen at all. 5.0.1-10 keeps each user's sockets in `~/.screen` and knows its real ids.

## Known-bad build 1: no passwd lookups (5.0.1-7 before slicc_pwd.c)

Rebuilt from this repo before #146, screen linked Emscripten's `getpwuid`
stub, which always returns NULL. Everything except `-v` fails:

```
screen -ls → rc 1, "getpwuid() can't identify your account!\r\n"
```

## Known-bad build 2: the old exec shim (published 5.0.1-6)

5.0.1-6 (old slicc-emscripten pipeline) reads `/etc/passwd` but execs the
window program through spawn + `execWait`. The window's parent is then the
intermediate forked child, not the screen server, and its own pid is not
one the kernel knows:

```
window's parent is not the screen server:
  "There is a screen on:\r\n\t1012.w\t(Detached)\n…ids 1015 1016\ncmd \n"
```

With #146 and the current exec shim, the window's `$PPID` is the server pid
from `-ls`, and `/proc/<pid>/cmdline` is the program (`sleep 20`, which bash
exec'd under the same pid).

## Empty wasm

With `bin/screen.wasm` truncated to 0 bytes, the checklist fails at the first
`screen`.

## Reattach from a second terminal (5.0.1-8, homescoop#162)

`cert/reattach.mjs` requires attach == visibility of the attaching terminal's
device from inside the session. On slicc-kernel 1.30.0 that device is
invisible (`ls: cannot access '/dev/tty2': No such file or directory`, run
in the session through `-X stuff`), so the case asserts the documented limit.

- **Strict variant** (require the attach): fails on 1.30.0, which is the bug.
  ```
  FAIL STRICT: not attached
  ```
  An instrumented build logged the server's side: `CTD type=2 recvfd=-1
  m_tty=/dev/tty2` → `secopen(/dev/tty2) failed errno=44`. No fd arrives
  (no SCM_RIGHTS on kernel sockets), and the path is not visible
  (slicc-kernel#192).
- **Positive branch:** with the attaching terminal opened first, it is
  `/dev/tty1`, the one device every process sees. Then `screen -r` from it
  reattaches fully (window redrawn, `$STY` = `1002.ra`, `[screen is
  terminating]` on exit), on the same build and kernel. Once #192 ships, the
  case requires exactly that from any terminal.

## Reattach from a second terminal, strict (5.0.1-9, slicc-kernel 1.35.1)

`cert/reattach.mjs` now requires the attach. On slicc-kernel 1.34.1 (before
#210) it fails at the visibility check:

```text
AssertionError [ERR_ASSERTION]: terminal B's device is not visible from the session: "ls: cannot access '/dev/tty2': No such file or directory\nvis-done\n"
```

On 1.35.1 it passes, with the published 5.0.1-8 binary as well: the screen
side needed no change.

## A build-day date in screen -v (5.0.1-10, #497)

Up to 5.0.1-10, `BUILD_DATE` in screen's `Makefile.in` was the time of the build, so
`bin/screen.wasm` differed between two builds of the same tree (npm-parity sweeps
38867940630 and 38873494942: same size, different bytes). `cert/checklist.mjs` now
expects the date from `source.epoch`. Against the published 5.0.1-10 it fails:

```text
AssertionError [ERR_ASSERTION]: BUILD_DATE comes from source.epoch (SOURCE_DATE_EPOCH), not the build day
+ 'Screen version 5.0.1 (build on 2026-10-13 02:10:52) \n'
- 'Screen version 5.0.1 (build on 2025-05-15 15:05:28) \n'
```

## 5.0.1-13: the inherited-ignore and flock shims (homescoop#973, #947; 2026-10-17)

5.0.1-13 links the updated `shims/slicc` (#960). A `constructor(101)` in `slicc_signals.c` seeds `SIG_IGN` for each signal the kernel's `sliccKernel.sigInherited()` reports; on a kernel without the hook it changes nothing. A strong `flock()` in `slicc_libc_gaps.c` goes through the `env.__syscall_flock` import, which answers 0 without the kernel half (slicc-kernel#967 and #968). The built wasm now imports `env.slicc_sig_inherited_js`, and `env.__syscall_flock` where the program calls `flock`. The published 5.0.1-12 imports neither, so on a hooked kernel it can't see an inherited ignore, and its `flock` never conflicts. The program code is unchanged, and the specs pass on 5.0.1-12 as well. The build also gets #908's prefix maps and DWARF strip.

## 5.0.1-14: publishConfig.tag and -Q windows (homescoop#1149, #662; 2026-10-20)

- **#1149:** 5.0.1-13's `package.json` has `"publishConfig": {"access": "public", "tag": "next"}`. A plain `npm publish` of that tarball would have gone to `next`, not `latest`. 5.0.1-14 has `{"access": "public"}`.
- **#662:** there's no negative, because it's upstream behaviour. Native screen 5.0.1, built on macOS from the recipe tarball (only `getpwnam_shadow` → `getpwnam` changed, to compile), gives `[]`, `[0 bash|1 two|]` and `[two]` for #662's script, exactly like wasm-screen. `process.c`: `ShowWindows(-1)` sets `where` only when there is a display, and `AddWindows()` returns an empty string for `where < 0`.

## 5.0.1-15: shim drift (homescoop#1491; 2026-10-21)

5.0.1-15 links the updated `shims/slicc`: a failed posix_spawn `open()` file action returns its errno (#1302), an empty `envp` stays empty, getaddrinfo reads `/etc/hosts` first (#580), `slicc-env.js` builds the environment from the kernel's values only, and on kernels that don't answer uname(2) the node name comes from `/etc/hostname`, `HOSTNAME`, then `slicc`. On #1491, npm-parity found that the build differs from the published 5.0.1-14 in `bin/screen` and `bin/screen.wasm`, so this is a packaging bump. The package's own code is unchanged. The behaviour tests are `shims/slicc/test`'s spawn, resolve and uname tests.

## 5.0.1-16: one README, and a window driven from outside (homescoop#1600, #1485; 2026-10-22)

- **#1600:** build.sh copied the recipe-root `packages/screen/README.md` over `package/README.md`, so the tarball shipped that copy instead of the committed package README. 5.0.1-16 deletes the root copy and the `cp`, and build.sh fails if a root README comes back. `cert/docs.mjs` on the published 5.0.1-15 (slicc-kernel 1.69.0, users enforce, 2026-10-22) fails, because its README has no section for the version it ships:

  ```text
  browser-cert: FAIL packages/screen/cert/docs.mjs
  AssertionError [ERR_ASSERTION]: the shipped README has a ## 5.0.1-15 section (homescoop#1600)
    expected: /^## 5\.0\.1-15 /m
  ```

- **#1485:** `cert/stuff-log.mjs` is coverage, not a defect fix: it passes on the published 5.0.1-15 as well. `prove-negative.mjs --spec stuff-log.mjs` (the same tarball with an empty wasm) fails it: `prove-negative: ok — cert failed on bad screen tarball (status 1; 1 of 2 spec(s) failed: stuff-log.mjs)`.

## Stale recipe notes (homescoop#1661; 2026-10-22, docs only, still 5.0.1-16)

`cert/docs.mjs` also reads `packages/screen/recipe.yaml`. With main's notes before #1661 (3c464d0) it fails on the first stale line:

```text
AssertionError [ERR_ASSERTION]: recipe.yaml notes say the package sets SCREENDIR=/tmp/screens; since 5.0.1-10 sockets live in ~/.screen (homescoop#1661)
```

The notes are not in the tarball, so this is not a packaging revision.

## 5.0.4-1: screen 5.0.4 (homescoop#2848; 2026-12-22)

Four new specs fail on the published 5.0.1-16; the `cert` job runs them (`negatives` in `meta.json`):

- `detach.mjs`: `root: screen -d far detaches the session in the other terminal`. In 5.0.1-16 the session stays attached (fixed in 5.0.2).
- `unicode.mjs`: `root: letters with combining accents, a wide character and an emoji reach the terminal as they are` (fixed in 5.0.2).
- `clipboard.mjs`: `root: a program in a window can set the terminal's clipboard` (new in 5.0.4).
- `auth.mjs` (homescoop#2865): `root: screen -P is refused and starts nothing`. 5.0.1-16, and 5.0.4 without `no-auth.patch`, turn authentication on, and no password is accepted.

`multiuser.mjs` and `test/update.mjs` are coverage. `docs.mjs` no longer asks for a README section per version; it still compares the shipped README with the committed one.

## 5.0.4-2: a current Emscripten and libc (2026-12-23)

screen is built with Emscripten 6.0.9 and its libc, through `scripts/emscripten-6-env.sh`. The `cert` job runs `libc.mjs` on the published 5.0.4-1, which fails with `THIRD-PARTY-NOTICES.md names Emscripten 4.0.23, not 6.0.9`. The spec's other rows pass there: they cover the new libc.

Screen's clock shows the time in TZ, through `shims/slicc/em6/slicc_tz.c`. The published 5.0.4-1 uses Emscripten's `localtime()`, which ignores `TZ` and takes the browser's time zone: `timezone.mjs` fails there with `TZ='Asia/Tokyo': …`, or already at `TZ='UTC'` in a browser with another time zone.
