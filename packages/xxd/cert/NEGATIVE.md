# Negative proof (xxd)

**Date:** 2026-10-07  
No SLICC patches on this package.

## Empty wasm

`prove-negative.mjs --package xxd` → FAIL (`WebAssembly.compile(): BufferSource argument is empty`).

## Wrong-output case (in-spec)

`cert/roundtrip.mjs` requires `xxd | xxd -r` to restore the original bytes
(`AB\n`). A no-op or truncated dump would fail the equality assert.

## 9.2.1192-3: the inherited-ignore and flock shims (homescoop#973, #947; 2026-10-17)

9.2.1192-3 links the updated `shims/slicc` (#960). A `constructor(101)` in `slicc_signals.c` seeds `SIG_IGN` for each signal the kernel's `sliccKernel.sigInherited()` reports; on a kernel without the hook it changes nothing. A strong `flock()` in `slicc_libc_gaps.c` goes through the `env.__syscall_flock` import, which answers 0 without the kernel half (slicc-kernel#967 and #968). The built wasm now imports `env.slicc_sig_inherited_js`, and `env.__syscall_flock` where the program calls `flock`. The published 9.2.1192-2 imports neither, so on a hooked kernel it can't see an inherited ignore, and its `flock` never conflicts. The program code is unchanged, and the specs pass on 9.2.1192-2 as well. The build also gets #908's prefix maps and DWARF strip.

## 9.2.1192-4: shim drift (homescoop#1491; 2026-10-20)

9.2.1192-4 links the updated `shims/slicc`: a failed posix_spawn `open()` file action returns its errno (#1302), an empty `envp` stays empty, getaddrinfo reads `/etc/hosts` first (#580), `slicc-env.js` builds the environment from the kernel's values only, and on kernels that don't answer uname(2) the node name comes from `/etc/hostname`, `HOSTNAME`, then `slicc`. On #1491, npm-parity found that the build differs from the published 9.2.1192-3 in `THIRD-PARTY-NOTICES.md` and `bin/xxd`, so this is a packaging bump. The package's own code is unchanged. `THIRD-PARTY-NOTICES.md` also gains the slicc-shims section that every wasm linking the shims now carries (homescoop#1388). The behaviour tests are `shims/slicc/test`'s spawn, resolve and uname tests.

## cert/version.mjs and cert/users.mjs (homescoop#519; 2026-12-21)

This is cert-only coverage, so the published 9.2.1514-1 passes the new rows: `roundtrip.mjs`, `version.mjs` and `users.mjs` pass on the dev pin, slicc-kernel 1.205.9 (xxd's cert names no kernel), with users enforce. The cert now installs wasm-coreutils 9.12.0-19 for `stat`.

How each row fails:

- **xxd -v and --version.** `prove-negative.mjs --spec version.mjs` empties the wasm, and the spec fails: `Error: WebAssembly.compile(): BufferSource argument is empty`.
- **xxd, -r, -p, -r -p and -i as cone in its 0700 home.** With `--users off`, cone's files come out as root's and its home as 0755, and the row fails: `root: stat -c %a %u:%g %n /home/cone data.bin dump.hex back.bin: stdout` (`755 0:0 /home/cone`, `644 0:0 data.bin`, …). The bytes are compared: a one-line break, `xxd -p` lines of 64 hex digits, fails with `cone: xxd -p data.bin: stdout` (native xxd writes 60).
- **root's /root/secret and /tmp/rootfile.** With `--users off` and the owner rows left out, cone's xxd reads root's file: `cone: xxd /root/secret: rc=0` (0 !== 2).

The expected bytes are native xxd from vim 9.2.1514's `src/xxd/xxd.c` (the recipe's source, sha256 checked), built with `-DUNIX` and run as a non-root user: `xxd -v` and `--version` print `xxd 2026-06-16 by Juergen Weigert et al.` on stderr, rc 0; the 3000-byte dump has sha256 `92bd1a17…d5df`; a missing file is `xxd: missing: No such file or directory`, rc 2; a file in a mode 000 directory is `xxd: …: Permission denied`, rc 2; and `xxd -r` onto a 0444 file is `xxd: …: Permission denied`, rc 3, leaving the file as it was.
