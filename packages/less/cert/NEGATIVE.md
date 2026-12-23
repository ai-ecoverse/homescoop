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

## cert/metachars.mjs, and the cert on a kernel with users (homescoop#1592; 2026-12-19)

Cert-only: the published 668.0.0-8 is certified as is. The cert kernel moves from slicc-kernel 1.26.6, which predates users (>= 1.57.0), so `"users": "enforce"` checked nothing, to the root `package.json` dev-pin, 1.205.3. Glue by path now runs on the cert kernel itself. `needsInstall` moves to wasm-bash 5.3.0-24, wasm-coreutils 9.12.0-18 and wasm-xz 5.8.4-8. wasm-xz 5.8.4-8 names its sibling commands as `*` peers, so nothing nests under it. `checklist.mjs`, `lessopen.mjs` and `metachars.mjs` pass on 1.205.3 under users enforce with the published 668.0.0-8 tarball (local run, 2026-12-19).

`metachars.mjs` has two kinds of rows. The first kind guards `--with-secure`, not secure-lessopen.patch. In less 668, `defines.h` sets `PIPEC`, `EDITOR` and `EXAMINE` to `!SECURE`, so a SECURE build compiles `|`, `v` and `:e` out, and they give "Command not available" whatever `secure_allow_features` holds. The patch's `init_secure` line changes only that runtime mask, so these rows pass with or without it. A local build with `--with-secure` dropped from `build.sh` (one line; not committed) fails each of them (8 of 26 assertions, `--soft`):

```
metachars.mjs:31: | status=null failed={"expect":"Command not available"} out="… a.txt (END) … |mark: "
metachars.mjs:31#2: v status=null failed={"expect":"Command not available"} out="… !vi +2 a.txt … sh: line 1: vi: command not found …"
metachars.mjs:31#3: :e status=null failed={"expect":"Command not available"} out="… Examine: "
```

The second kind is the LESSOPEN rows, which need the patch. Without it, a SECURE build sets `secure_allow_features = 0`, so `open_altfile` returns before it reads `LESSOPEN`, and the file is shown as is. The PWNED check alone would then pass with nothing quoted, which is why the rows also require LESSCLOSE's `closed q;touch PWNED -` line: it proves that LESSOPEN ran on that name. The published 668.0.0-6 (no patch, and a stub `popen`) fails those rows, 7 of 26 assertions (`--soft`, slicc-kernel 1.205.3, users enforce):

```
metachars.mjs:47: LESSOPEN and LESSCLOSE ran on the quoted name   (actual '', expected 'closed q;touch PWNED -\n')
metachars.mjs:51: filter out="semi\ncolon\n" err=cat: close.log: No such file or directory
metachars.mjs:56: with LESSMETACHARS=x less leaves the ; unquoted and the shell runs touch PWNED
```

The last row is the control for the PWNED check. less quotes `%s` through `shell_quote`, which escapes each character listed in `LESSMETACHARS` (by default `;`, space and the shell's other metacharacters). With `LESSMETACHARS=x`, the same `LESSOPEN='|cat %s' less 'q;touch PWNED'` runs `cat q;touch PWNED`, and the kernel's shell makes `PWNED`. So a `%s` that wasn't quoted leaves the file behind, and the spec sees it.

## 668.0.0-9: hyperlinks with -R (2026-12-22)

With `-R`, less now checks hyperlinks the way upstream's newest code does and shows invalid ones as text (`osc8-checks.patch`). `cert/links.mjs` compares the bytes less writes to a pty, as root and as a user. The published 668.0.0-8 passes the rows for valid input and fails the rows for invalid links; the `cert` job runs it (`negatives` in `meta.json`):

```
root: a control byte in the parameters is shown as text: row 1 of 64
```

## 668.0.0-10: musl's current regcomp (2026-12-22)

668.0.0-10 uses musl's current regcomp, and the published 668.0.0-9 the one from Emscripten 4.0.23's libc. The build tells them apart in less.wasm. `scripts/musl-regcomp.sh check` on the published 668.0.0-9 fails:

```text
musl-regcomp: FAIL less.wasm: musl current regcomp 0 time(s), want 1; Emscripten libc regcomp 1 time(s), want 0
```

`cert/search.mjs` passes on both. It guards searches that must not change, so it has no `negatives` row.

## 668.0.0-12: a current Emscripten and libc (2026-12-23)

less is built with Emscripten 6.0.9 and its libc, through `scripts/emscripten-6-env.sh`. The `cert` job runs `libc.mjs` on the published 668.0.0-11, which fails with `musl-qsort: FAIL bin/less.wasm: … current qsort 0 time(s), want 1`. The spec's other rows pass there: they cover the new libc.

### OSC sequences that aren't links (homescoop#2836)

With `-R`, 668.0.0-12 removes a window title, OSC 7, OSC 133 and every other OSC sequence that isn't a link as a whole, up to its BEL or ST. 668.0.0-11 removes only the start, so `ESC ] 0 ; a title ST` leaves ` title` on the screen. `links.mjs` fails there (`negatives`):

```
root: an OSC sequence that is no link is shown as text: row 1 of 87
```

One row changed: `ESC ] 8 m part` without an end now hides the rest of its line, as in upstream's newest code. It used to show ` part`.
