# Negative proof (wasm-ncurses-utils)

## 6.5.0-4: the inherited-ignore and flock shims (homescoop#973, #947; 2026-10-17)

6.5.0-4 links the updated `shims/slicc` (#960). A `constructor(101)` in `slicc_signals.c` seeds `SIG_IGN` for each signal the kernel's `sliccKernel.sigInherited()` reports; on a kernel without the hook it changes nothing. A strong `flock()` in `slicc_libc_gaps.c` goes through the `env.__syscall_flock` import, which answers 0 without the kernel half (slicc-kernel#967 and #968). The built wasm now imports `env.slicc_sig_inherited_js`, and `env.__syscall_flock` where the program calls `flock`. The published 6.5.0-3 imports neither, so on a hooked kernel it can't see an inherited ignore, and its `flock` never conflicts. The program code is unchanged, and the specs pass on 6.5.0-3 as well. The build also gets #908's prefix maps and DWARF strip.

## 6.5.0-5: no build directory in the terminfo search list (homescoop#1009; 2026-10-20)

npm's 6.5.0-4 fails the new build.sh guard: `grep -laF /tmp/homescoop-work` matches `bin/clear.wasm`, `bin/tput.wasm` and `bin/tset.wasm`, whose `strings` list `/tmp/homescoop-work/ncurses-utils/wasm-prefix/share/terminfo` before `/usr/share/terminfo`. The 6.5.0-5 build has only `/usr/share/terminfo` (and `%s/.terminfo`). checklist.mjs passes on its cert kernel under users enforce.

## 6.5.0-6: shim drift (homescoop#1491; 2026-10-21)

6.5.0-6 links the updated `shims/slicc`: a failed posix_spawn `open()` file action returns its errno (#1302), an empty `envp` stays empty, getaddrinfo reads `/etc/hosts` first (#580), `slicc-env.js` builds the environment from the kernel's values only, and on kernels that don't answer uname(2) the node name comes from `/etc/hostname`, `HOSTNAME`, then `slicc`. On #1491, npm-parity found that the build differs from the published 6.5.0-5 in `bin/clear`, `bin/tput` and `bin/tset`, so this is a packaging bump. The package's own code is unchanged. The behaviour tests are `shims/slicc/test`'s spawn, resolve and uname tests.

## cert/users.mjs: tput as a user, and the terminfo search list (homescoop#1850, #1490; 2026-12-20)

This is cert-only coverage, so the published 6.5.0-6 passes the new rows. `checklist.mjs` and `users.mjs` pass on slicc-kernel 1.205.7 with users enforce. The cert kernel moves from 1.17.4 to 1.205.7, the dev pin, and `needsInstall` to wasm-bash 5.3.0-25 and wasm-coreutils 9.12.0-19 (npm latest, no dependencies). 1.17.4 predates users (>= 1.57.0), so `"users": "enforce"` checked nothing there, and `users.mjs` stops at its first line: `TypeError: Cannot read properties of undefined (reading 'add')`.

How each row fails:

- **Root's 0700 terminfo directory.** With `--users off` cone's tput reads it, and both rows fail: `cone: TERMINFO=/home/cone/locked TERM=vt220 tput longname: stdout` is `DEC VT220` with rc 0, and so is the `TERMINFO_DIRS` row.
- **cone's ~/.terminfo.** One broken line that expects root's ids (`const ids = "0:0"`) fails with `644 1000:1000 .terminfo/s/screen-256color`. The lookup itself depends on cone's `HOME`. With `HOME=/tmp` on the run after the copy, it fails: rc 3, `tput: unknown terminal "screen-256color"`.
- **~/.terminfo, TERMINFO_DIRS and /usr/share/terminfo.** Each row first checks that the entry isn't found (rc 3, `tput: unknown terminal "…"`), and then that it is found after the copy. A tput that didn't search that place would give the first result twice and fail the second check.

The expected bytes are from native ncurses 6.5 `tput`, built from the recipe's tarball with the package's letter-directory layout and run as a non-root user. An unreadable (mode 000) directory as `TERMINFO` or in `TERMINFO_DIRS` gives `tput: unknown terminal "tmux-256color"` with rc 3. `~/.terminfo` and `TERMINFO_DIRS` are searched after a `TERMINFO` that doesn't exist. The package ships `clear`, `tput`, `tset` and `reset`, not `infocmp`.

## cert/search-list.mjs: the terminfo search list at run time (homescoop#1850, #1490; 2026-12-22)

This is cert-only coverage, so the published 6.5.0-6 is certified as it is. `TERMINFO=/nonexistent TERM=screen-256color tput colors` is rc 3 with `tput: unknown terminal "screen-256color"`, and 256 once the package's `s/screen-256color` is in `/usr/share/terminfo`, in cone's `$HOME/.terminfo` or in a directory in `TERMINFO_DIRS`. The same entry in `/tmp/homescoop-work/ncurses-utils/wasm-prefix/share/terminfo` stays rc 3.

How each row fails:

- **The build directory (homescoop#1009).** `cert/meta.json` `negatives` runs `search-list.mjs` on npm's 6.5.0-4, which fails with `the build directory 6.5.0-4 searched, /tmp/homescoop-work/ncurses-utils/wasm-prefix/share/terminfo (homescoop#1009): cone: TERMINFO=/nonexistent TERM=screen-256color tput colors: stdout`: it finds the entry there and prints `256`. `strings bin/tput.wasm` of 6.5.0-1 to 6.5.0-4 lists that directory before `/usr/share/terminfo`; 6.5.0-5 and 6.5.0-6 list only `/usr/share/terminfo` and `%s/.terminfo`.
- **/usr/share/terminfo, $HOME/.terminfo and TERMINFO_DIRS.** Every published version searches all three, so no older version fails these rows. Each place is checked three ways: rc 3 before its copy, 256 with it, and rc 3 again once the copy is removed (`$HOME/.terminfo` also with `HOME=/tmp`, `TERMINFO_DIRS` also unset). A tput that didn't search the place fails the 256 check; one that found the entry somewhere else fails an rc 3 check. `TERMINFO_DIRS=/nonexistent:/home/cone/ti` checks that the list's second entry is searched.

## Rebuilt and compared (homescoop#1850, #808; 2026-12-22)

ncurses-utils is off `scripts/reproducible-pending.json`, so ladder-build's `rebuild` job builds it a second time from another directory, WORK and user, and `reproducible` compares the two `package.tgz`. There is no `same_path:` and no `reproducible:` key. On PR #2751 both builds are `a5a484253fadd4d27b857471c386156e9db49e8b1049f88644a31b6b60f2aa0d`, the same bytes as npm's 6.5.0-6 (npm-parity `same`). `scripts/test/reproducible-optin.test.mjs` requires classify's rebuild set to hold every built recipe that isn't on the pending list, so it fails if ncurses-utils leaves the rebuild set without being re-listed.

## 6.6.0-2: system(), and a current Emscripten and libc (homescoop#2901; 2026-12-23)

`tput` and `tset` call `system()` for a terminfo entry that names a program (`iprog`). 6.6.0-1 had only Emscripten's own `system()`, which does nothing in a browser and keeps `tput`, `tset` and `reset` from starting where slicc-kernel runs Emscripten programs itself. 6.6.0-2 links the slicc shims' `system()`.

The `cert` job runs `libc.mjs` on the published 6.6.0-1, which fails with `tput init runs the entry's program (iprog) through system(): "<is2>"`: the entry's string is sent, but its program doesn't run. `kernel-mode-imports` in the build log counts 3 of 3 programs with every import; 6.6.0-1 has 1 of 3.

ncurses-utils is now built with Emscripten 6.0.9 and its libc, through `scripts/emscripten-6-env.sh`. The spec's other rows cover the new libc.
