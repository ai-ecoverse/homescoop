# Negative proof (less)

**Date:** 2026-10-09
No patches. Not in `scripts/ci-certified.json`.

## Empty wasm

With `bin/less.wasm` truncated to 0 bytes, the checklist fails at the first
`less` (slicc-kernel 1.23.0, Node entry; certified on 1.26.6):

```
CompileError: WebAssembly.compile(): BufferSource argument is empty
```

## Known-bad build: no terminal fallbacks

`build.sh` with `--with-fallbacks=dumb` instead of
`xterm-256color,xterm,vt100,dumb` (built locally, not committed): ncurses
then has no terminfo for the kernel's `TERM=xterm-256color`, and the first
pty case fails (slicc-kernel 1.23.0, Node entry; certified on 1.26.6):

```
-F -X status=null out="WARNING: terminal is not fully functional\r\nPress RETURN to continue "
```

## Spec non-vacuous

The pty cases compare the rendered text (escape sequences stripped) and the
exact `-N`, `-S` and highlight sequences. Each must exit by itself (`-F`),
or on `q` after the expected prompt; a hang is reported as `status=null`
with the output so far. Secure mode is asserted through the refusal
message, not by its absence.

## 668.0.0-5: the inherited-ignore and flock shims (homescoop#973, #947; 2026-10-17)

668.0.0-5 links the updated `shims/slicc` (#960). A `constructor(101)` in `slicc_signals.c` seeds `SIG_IGN` for each signal the kernel's `sliccKernel.sigInherited()` reports; on a kernel without the hook it changes nothing. A strong `flock()` in `slicc_libc_gaps.c` goes through the `env.__syscall_flock` import, which answers 0 without the kernel half (slicc-kernel#967 and #968). The built wasm now imports `env.slicc_sig_inherited_js`, and `env.__syscall_flock` where the program calls `flock`. The published 668.0.0-4 imports neither, so on a hooked kernel it can't see an inherited ignore, and its `flock` never conflicts. The program code is unchanged, and the specs pass on 668.0.0-4 as well. The build also gets #908's prefix maps and DWARF strip.

## 668.0.0-6: shim drift (homescoop#1491; 2026-10-20)

668.0.0-6 links the updated `shims/slicc`: a failed posix_spawn `open()` file action returns its errno (#1302), an empty `envp` stays empty, getaddrinfo reads `/etc/hosts` first (#580), `slicc-env.js` builds the environment from the kernel's values only, and on kernels that don't answer uname(2) the node name comes from `/etc/hostname`, `HOSTNAME`, then `slicc`. On #1491, npm-parity found that the build differs from the published 668.0.0-5 in `THIRD-PARTY-NOTICES.md` and `bin/less`, so this is a packaging bump. The package's own code is unchanged. `THIRD-PARTY-NOTICES.md` also gains the slicc-shims section that every wasm linking the shims now carries (homescoop#1388). The behaviour tests are `shims/slicc/test`'s spawn, resolve and uname tests.

## 668.0.0-7: LESSOPEN and LESSCLOSE run (homescoop#1484; 2026-10-21)

Two things kept `LESSOPEN` from working. less is configured `--with-secure`, and a SECURE compile sets `secure_allow_features = 0`, which also turns off `LESSOPEN` and `LESSCLOSE` (`SF_LESSOPEN`), not only the shell escape. And less's `popen()` was Emscripten's ENOSYS stub, because the `less` shims profile had no spawn. 668.0.0-7 adds `secure-lessopen.patch`: a SECURE build allows `SF_LESSOPEN` and nothing else, so `!`, `|`, `v`, `:e`, `s` and the lesskey and history files stay refused. The patch also gates `osc8_open()` itself on `SF_OSC8_OPEN`, which stays off. Upstream checks `SF_OSC8_OPEN` only for the `^O^O` key, and a second mouse click on a selected OSC 8 link calls `osc8_open()` directly, which runs the `LESS_OSC8_*` handler through `popen` and its output through `system`, and it links the shims' `cli` profile whole-archive with `homescoop_slicc_link_archive`, so `popen`/`pclose` go through the shims' `posix_spawn`.

`cert/lessopen.mjs` on the published 668.0.0-5 and 668.0.0-6, the npm latest (slicc-kernel 1.26.6, Node entry, `--soft`; 11 of 28 assertions fail on each, the same lines; on them the OSC 8 rows fail only on the message, since `popen` is a stub there):

```
LESSOPEN='|cat %s' LESSCLOSE='echo closed %s %s >> close.log' less a.txt; cat close.log: rc 1 alpha
beta
cat: close.log: No such file or directory
|tr out="alpha\nbeta\n"   (expected "ALPHA\nBETA\n")
alt file out="alpha\nbeta\n"   (expected "ALPHA\nBETA\n")
xz status=null out="\"b.txt.xz\" may be a binary file.  See it anyway? "
```

The OSC 8 rows were added after a review of the first -7 head (3a630197, the `SF_LESSOPEN` line without the `osc8_open()` gate). Its local build fails them: the second click shows `!touch osc8opener` and `link done`, and the handler's marker file exists (2 of 28 assertions fail):

```
lessopen.mjs:76: osc8 click out="… \u001b[7mLink: file:///home/lessopen/a.txt  (press RETURN) … !touch osc8opener … link done  (press RETURN)"
lessopen.mjs:95: an OSC8 handler or opener ran in the secure build
```

The local build of 668.0.0-7 with both hunks passes `checklist.mjs` and `lessopen.mjs` on the same kernel.

## 668.0.0-8: shim drift, posix_spawn marks dup'd stdio slots (homescoop#2369; 2026-12-04)

668.0.0-8 links the updated `shims/slicc/slicc_spawn.c`. After the `[target, source]` pairs for fds above 2, `posix_spawn` now sends one pair `[n, source]` for each stdio slot whose last file action is a dup2, so the kernel can tell `adddup2(n, n)` from an untouched close-on-exec fd (slicc-kernel#2460 reads it). The stdio array is unchanged, and older kernels skip the pairs. On #2371, npm-parity found that the build differs from the published 668.0.0-7 in `bin/less.wasm`, so this is a packaging bump. The package's own code is unchanged. The behaviour tests are `shims/slicc/test/spawn.test.mjs`'s close-on-exec cases, which fail with the old shim.
