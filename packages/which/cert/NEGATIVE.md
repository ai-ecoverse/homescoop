# Negative proof (which)

**Date:** 2026-10-08  
CI-certified (thr_b83wwqmt4e): `@ai-ecoverse/wasm-which@2.23.0-1` on slicc-kernel #88 / 1.12+; listed in `scripts/ci-certified.json`.

## Empty wasm

`prove-negative.mjs --package which` → FAIL
(`WebAssembly.compile(): BufferSource argument is empty`).

## Spec non-vacuous

`cert/checklist.mjs` requires:

- `which ls` returns a `/bin` or `/usr/bin` path
- `which -a` lists two PATH providers for the same name
- missing command exits 1
- `which which` finds itself

## users.mjs (users enforce, #687)

**Date:** 2026-10-16, slicc-kernel 1.102.6 `--users enforce`.

- `prove-negative.mjs --package which --spec users.mjs --users enforce` → FAIL
  (`WebAssembly.compile(): BufferSource argument is empty`).
- `@ai-ecoverse/wasm-which@2.23.0-1` (no slicc credentials) passes users.mjs
  on 1.102.6 as well: the kernel answers the uid/gid and refuses the files
  itself, so which's own class test gets the same inputs. The spec guards the
  behaviour, not the link; host-run's `check-slicc-cred.mjs` guards the link.
  (2.23.0-1 does fail glue-by-path: 0644 `bin/which`, `EACCES`.)

## 2.23.0-4: the inherited-ignore and flock shims (homescoop#973, #947; 2026-10-17)

2.23.0-4 links the updated `shims/slicc` (#960). A `constructor(101)` in `slicc_signals.c` seeds `SIG_IGN` for each signal the kernel's `sliccKernel.sigInherited()` reports; on a kernel without the hook it changes nothing. A strong `flock()` in `slicc_libc_gaps.c` goes through the `env.__syscall_flock` import, which answers 0 without the kernel half (slicc-kernel#967 and #968). The built wasm now imports `env.slicc_sig_inherited_js`, and `env.__syscall_flock` where the program calls `flock`. The published 2.23.0-3 imports neither, so on a hooked kernel it can't see an inherited ignore, and its `flock` never conflicts. The program code is unchanged, and the specs pass on 2.23.0-3 as well. The build also gets #908's prefix maps and DWARF strip.

## 2.23.0-5: shim drift (homescoop#1491; 2026-10-20)

2.23.0-5 links the updated `shims/slicc`: a failed posix_spawn `open()` file action returns its errno (#1302), an empty `envp` stays empty, getaddrinfo reads `/etc/hosts` first (#580), `slicc-env.js` builds the environment from the kernel's values only, and on kernels that don't answer uname(2) the node name comes from `/etc/hostname`, `HOSTNAME`, then `slicc`. On #1491, npm-parity found that the build differs from the published 2.23.0-4 in `THIRD-PARTY-NOTICES.md` and `bin/which`, so this is a packaging bump. The package's own code is unchanged. `THIRD-PARTY-NOTICES.md` also gains the slicc-shims section that every wasm linking the shims now carries (homescoop#1388). The behaviour tests are `shims/slicc/test`'s spawn, resolve and uname tests.

## Rebuilt and compared (homescoop#1863, #808; 2026-12-22)

which is off `scripts/reproducible-pending.json`, so ladder-build's `rebuild` job builds it a second time from another directory, WORK and user, and `reproducible` compares the two `package.tgz`. No `same_path:` and no `reproducible:` key: the default (the whole tarball, from a different path) applies. `scripts/test/reproducible-optin.test.mjs` lists which among the recipes that must be off the pending list and in classify's rebuild set; on main it fails with `which is still in scripts/reproducible-pending.json`. The program, the recipe and the build are unchanged, so the specs are too.

## 2.26.0-1: which 2.26 (2026-12-22)

- **The build.** With `CFLAGS="-O2"`, 2.26 doesn't compile: its configure turns on `-std=gnu23`, where the bundled getopt.h's `extern int getopt();` means `getopt(void)`, and `which.o` stops with "conflicting types for 'getopt'". `-std=gnu17` builds it as 2.23 was built.
- **cert/stdin.mjs.** The published 2.23.0-5 fails its first row: `which --version` is 2.23. The other rows are new coverage. Native which 2.26 and 2.23 both pass them, because 2.24 to 2.26 fix reads and writes outside a buffer that don't change what these rows print.

## 2.26.0-2: a current Emscripten and libc (2026-12-23)

which is built with Emscripten 6.0.9 and its libc, through `scripts/emscripten-6-env.sh`. The `cert` job runs `libc.mjs` on the published 2.26.0-1, which fails with `THIRD-PARTY-NOTICES.md names Emscripten 4.0.23, not 6.0.9`. The spec's other rows pass there: they cover the new libc.
