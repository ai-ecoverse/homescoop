# Negative proof (wasm-gmake)

## 4.4.1-7: no DWARF, no build paths (homescoop#908; 2026-10-17)

`node scripts/check-no-debug.mjs gmake` (host-run's #908 check) fails on the published 4.4.1-6: 1 file(s) ship 943,004 bytes of DWARF.

The published 4.4.1-6 also has 2 occurrence(s) of the CI build directory `/tmp/homescoop-work` in bin/make.wasm (`__FILE__` strings and DWARF), so the bytes depend on where it was built.

4.4.1-7 is built with `-ffile-prefix-map` (the checkout as `/src`, WORK as `/build`, PREFIX as `/prefix`), and host-run strips every wasm module, archive and object with `llvm-objcopy --strip-debug`. The name section stays, and check-no-debug asserts that no other section is lost. The package code is unchanged, so its specs pass on 4.4.1-6 too; the negative is the #908 check.

`cert/make.mjs` is new (homescoop#426). It passes on the published 4.4.1-6 and on this build, under users enforce on 1.110.1 (local run), so the negative is the #908 check above.

## 4.4.1-8: the shim's posix_spawnp searches PATH (slicc-kernel#1165, homescoop#1264; 2026-10-19)

4.4.1-8 links the updated `shims/slicc/slicc_spawn.c`. `posix_spawnp` was plain `posix_spawn`; it now searches PATH as execvp does. A candidate that isn't an executable regular file is skipped, and a bare name that isn't found anywhere still goes to the kernel catalog. On #1264, npm-parity found that the build differs from the published 4.4.1-7 in bin/make.wasm, so this is a packaging bump. The package's own code is unchanged. The behaviour test is coreutils' `cert/spawnp-path.mjs` (`timeout`, the shim's one Emscripten caller that a cert drives).

## 4.4.1-9: shim drift (homescoop#1491; 2026-10-20)

4.4.1-9 links the updated `shims/slicc`: a failed posix_spawn `open()` file action returns its errno (#1302), an empty `envp` stays empty, getaddrinfo reads `/etc/hosts` first (#580), `slicc-env.js` builds the environment from the kernel's values only, and on kernels that don't answer uname(2) the node name comes from `/etc/hostname`, `HOSTNAME`, then `slicc`. On #1491, npm-parity found that the build differs from the published 4.4.1-8 in `THIRD-PARTY-NOTICES.md`, `bin/make` and `bin/make.wasm`, so this is a packaging bump. The package's own code is unchanged. `THIRD-PARTY-NOTICES.md` also gains the slicc-shims section that every wasm linking the shims now carries (homescoop#1388). The behaviour tests are `shims/slicc/test`'s spawn, resolve and uname tests.

## 4.4.1-10: shim drift, posix_spawn marks dup'd stdio slots (homescoop#2369; 2026-12-04)

4.4.1-10 links the updated `shims/slicc/slicc_spawn.c`. After the `[target, source]` pairs for fds above 2, `posix_spawn` now sends one pair `[n, source]` for each stdio slot whose last file action is a dup2, so the kernel can tell `adddup2(n, n)` from an untouched close-on-exec fd (slicc-kernel#2460 reads it). The stdio array is unchanged, and older kernels skip the pairs. On #2371, npm-parity found that the build differs from the published 4.4.1-9 in `bin/make.wasm`, so this is a packaging bump. The package's own code is unchanged. The behaviour tests are `shims/slicc/test/spawn.test.mjs`'s close-on-exec cases, which fail with the old shim.

## Jobserver FIFO on the current cert kernel; rebuilt and compared (homescoop#1844, #924, #808; 2026-12-22)

The cert kernel moves from slicc-kernel 1.110.1 to 1.206.4, the dev pin, with wasm-bash 5.3.0-25 and wasm-coreutils 9.12.0-19. Real FIFOs (mkfifo(2), opens that wait for the other side) came in 1.115.0. `cert/make.mjs` passes on 1.206.4 unchanged.

`cert/jobserver.mjs` is new. On 1.206.4, `make -j2` makes its jobserver a FIFO, `/tmp/GMfifo<pid>`, and names it in MAKEFLAGS (`--jobserver-auth=fifo:`). The spec's two targets each wait until the other has started, so the second has to get its token from the FIFO. A sub-make joins the same FIFO by its path, and a reader and a writer run as two jobs pass a line through a FIFO from coreutils mkfifo.

The negative is the kernel: `negatives` in `cert/meta.json` runs `jobserver.mjs` with the published 4.4.1-9 on slicc-kernel 1.110.1, with that cert's wasm-bash 5.3.0-19 and wasm-coreutils 9.12.0-9. There make prints `make: jobserver mkfifo: /tmp/GMfifo1000: Operation not permitted`, falls back to a pipe (`--jobserver-auth=3,4`), and the spec fails on its first row: `make -j2 sets up its jobserver without a warning; stderr: make: jobserver mkfifo: /tmp/GMfifo1000: Operation not permitted`. 4.4.1-9 passes `jobserver.mjs` on 1.206.4, so the package isn't what fails it (both checked on the kernel's Node entry, users enforce).

homescoop#2766 took gmake off `scripts/reproducible-pending.json`, and this PR's `reproducible` job is the proof: ladder-build's `rebuild` job builds it a second time from another directory, WORK and user, and `reproducible` compares the two `package.tgz`. No `same_path:` and no `reproducible:` key: the default applies. This is cert-only: the published 4.4.1-10 is certified as is.

## 4.4.1-11: make restarts after it remakes its Makefile (homescoop#2781; 2026-12-22)

After make remakes its own Makefile or a file it includes, it starts itself again with `execvp`. 4.4.1-10 linked the `make` shim archive lazily, and Emscripten's `libstubs.a` has a weak `execve` in a member that make needs anyway, so that stub won and returned ENOEXEC: `remake`, then `make: /bin/sh: Exec format error`, rc 127. `make.wasm` had no `env.slicc_execve_js` import. The `-u` flags of `homescoop_slicc_keep_spawn` alone don't change that (a relink with them has the same imports); 4.4.1-11 links the archive with `--whole-archive`.

The link maps of the two builds differ only in `execve` (now `slicc_exec.o`) and what it calls: `reset_handlers`, `exit_as`, `slicc_spawn_capture`, `getpgrp`. `posix_spawn`, `waitpid`, `pselect` and the signal shims come from the same objects as before, so make starts recipes, `$(shell …)` and `-jN` as it did.

`cert/restart.mjs` is new. `negatives` in `cert/meta.json` runs it with the published 4.4.1-10 on the cert kernel, where it fails on its first row: `root: make remakes its Makefile and starts again: rc 127, stdout: remake, stderr: make: /bin/sh: Exec format error`.

`test/old-kernel.mjs` runs the same rows on slicc-kernel 1.17.0, the last one without an `execve` of its own. 4.4.1-10 fails there with the same message.

`check-exec-imports.mjs` fails on the published 4.4.1-10's `make.wasm`: `exec-imports: FAIL … lacks env.slicc_execve_js, env.slicc_exec_wait_js`.

## --output-sync prints every line once, from slicc-kernel 1.209.1 (homescoop#2817; 2026-12-22)

**On slicc-kernel before 1.209.1, `make --output-sync` (`-O`, `-Oline`, `-Otarget`, `-Orecurse`) prints lines twice or more.** Without `-O`, or with `-Onone`, each line comes once. make still runs each recipe once; only the output is repeated. The package has no `engines.slicc-kernel` and gains none for this.

make sends a target's output to a temporary file, copies the file to stdout when the target is done, and empties it with `ftruncate(fd, 0)`. Before 1.209.1 that call returned 0 but left the contents once a recipe had written to the file (slicc-kernel#2766), so make copied the file again when it closed it. gmake and the slicc shims are unchanged, so this is cert-only: the published 4.4.1-11 is certified as is.

The cert kernel moves from 1.206.4 to 1.209.1, and `cert/output-sync.mjs` is new.

The negative is the kernel: `negatives` in `cert/meta.json` runs `output-sync.mjs` with the published 4.4.1-10 on slicc-kernel 1.206.4, where it fails with `root: make -Oline -j4, stdout: every line once`. It names 4.4.1-10 because a negative has to be older than the pull request's own version, which stays 4.4.1-11. Checked on the kernel's Node entry, users enforce:

| wasm-gmake | slicc-kernel | `output-sync.mjs` |
| --- | --- | --- |
| 4.4.1-10 and 4.4.1-11 | 1.206.4 | fails with that text |
| 4.4.1-11 | 1.209.0 | fails with that text |
| 4.4.1-10 and 4.4.1-11 | 1.209.1 | passes |

The spec also passes on native GNU make 4.4.1, as one ordinary user.

## 4.4.1-12: a current Emscripten and libc (2026-12-23)

gmake is built with Emscripten 6.0.9 and its libc, through `scripts/emscripten-6-env.sh`. The `cert` job runs `libc.mjs` on the published 4.4.1-11, which fails with `musl-qsort: FAIL bin/make.wasm: … current qsort 0 time(s), want 1`. The spec's other rows pass there: they cover the new libc.

Make --debug=v and make -p show file times in TZ, through `shims/slicc/em6/slicc_tz.c`. The published 4.4.1-11 uses Emscripten's `localtime()`, which ignores `TZ` and takes the browser's time zone: `timezone.mjs` fails there with `TZ='Asia/Tokyo': …`, or already at `TZ='UTC'` in a browser with another time zone.
