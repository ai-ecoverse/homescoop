# Negative proof (bzip2)

## bzip2recover aborts at EOF (published 1.0.8-1)

`checklist.mjs` on slicc-kernel 1.69.0 (Node entry, 2026-10-13). Upstream prints block offsets with `MaybeUInt64_FMT "%Lu"`, a long-double length modifier that musl's printf rejects for an integer: the call fails with errno `EINVAL`. `bsGetBit` takes any nonzero `errno` at EOF for a read error, so 1.0.8-1 prints empty offsets and gives up without writing a file:

```text
bzip2recover: searching for block boundaries ...
   block 1 runs from    block 2 runs from    block 3 runs from bzip2recover: I/O error reading `data.bz2', possible reason follows.
bzip2recover: Invalid argument
bzip2recover: warning: output file(s) may be incomplete.
```

1.0.8-2 applies `bzip2recover-llu.patch` (`"%llu"`, as Debian and Fedora do) and writes `rec00001data.bz2` … `rec00003data.bz2`.

## 1.0.8-5: the inherited-ignore and flock shims (homescoop#973, #947; 2026-10-17)

1.0.8-5 links the updated `shims/slicc` (#960). A `constructor(101)` in `slicc_signals.c` seeds `SIG_IGN` for each signal the kernel's `sliccKernel.sigInherited()` reports; on a kernel without the hook it changes nothing. A strong `flock()` in `slicc_libc_gaps.c` goes through the `env.__syscall_flock` import, which answers 0 without the kernel half (slicc-kernel#967 and #968). The built wasm now imports `env.slicc_sig_inherited_js`, and `env.__syscall_flock` where the program calls `flock`. The published 1.0.8-4 imports neither, so on a hooked kernel it can't see an inherited ignore, and its `flock` never conflicts. The program code is unchanged, and the specs pass on 1.0.8-4 as well. The build also gets #908's prefix maps and DWARF strip.

## 1.0.8-6: shim drift (homescoop#1491; 2026-10-20)

1.0.8-6 links the updated `shims/slicc`: a failed posix_spawn `open()` file action returns its errno (#1302), an empty `envp` stays empty, getaddrinfo reads `/etc/hosts` first (#580), `slicc-env.js` builds the environment from the kernel's values only, and on kernels that don't answer uname(2) the node name comes from `/etc/hostname`, `HOSTNAME`, then `slicc`. On #1491, npm-parity found that the build differs from the published 1.0.8-5 in `THIRD-PARTY-NOTICES.md` and `bin/bzip2`, so this is a packaging bump. The package's own code is unchanged. `THIRD-PARTY-NOTICES.md` also gains the slicc-shims section that every wasm linking the shims now carries (homescoop#1388). The behaviour tests are `shims/slicc/test`'s spawn, resolve and uname tests.

## 1.0.8-7: the README names only the commands it has (homescoop#2432; 2026-12-07)

A packaging-only repack of 1.0.8-6: README.md is the only new file. 1.0.8-6's README says the package "also ships `bzgrep` / `bzdiff` shell scripts", but `slicc.commands` has only `bzip2`, `bunzip2`, `bzcat` and `bzip2recover`, so neither runs as a command in SLICC 7 (upstream's two scripts sit in `bin/` as plain files, as before). `scripts/test/package-readme-claims.test.mjs` against 1.0.8-6's README: **FAIL**:

```text
bzip2: README says "ships `bzgrep` / `bzdiff` shell scripts", but package.json's slicc.commands has no bzgrep (homescoop#2432)
bzip2: README says "ships `bzgrep` / `bzdiff` shell scripts", but package.json's slicc.commands has no bzdiff (homescoop#2432)
```

1.0.8-7's README says they aren't commands, and the test passes.

## cert/users.mjs: bzip2 as a user (homescoop#819, #1219; 2026-12-21)

This is cert-only coverage, so the published 1.0.8-7 passes the new rows: `users.mjs` and `checklist.mjs` pass on the cert kernel, slicc-kernel 1.69.0, with users enforce, and `users.mjs` also passes on the dev pin, 1.205.9. 1.69.0 has users (>= 1.57.0), so the cert kernel stays.

How each row fails:

- **bzip2 -k, -t and -dc as cone in its 0700 home.** With `--users off`, cone's home is 0755 and the row fails: `cone: stat -c "%a %u:%g" "$HOME": stdout` (`755 1000:1000`, not `700`). The archive's size and sha256 are compared: a one-line break, `bzip2 -1 -k data`, fails with `644 1000:1000 25483 data.bz2` (not 25147).
- **root's files under /root.** With `--users off` and the home row left out, cone's `bzip2 -k /root/secret` gets as far as the output file: `bzip2: Output file /root/secret.bz2 already exists.`, not `Permission denied`.

The expected bytes are native bzip2 1.0.8, built from the recipe's tarball (sha256 checked), run as a non-root user. `seq 1 20000 | bzip2` is 25147 bytes, sha256 `11bc4536…106a`. In a mode 000 directory, `bzip2 -k` and `bzip2 -dc` give `bzip2: Can't open input file …: Permission denied.` and `bzip2 -t` gives `bzip2: Can't open input …: Permission denied.`, each rc 1.

## 1.0.8-8: CVE-2026-42250, and a current Emscripten and libc (2026-12-23)

`bzip2recover-cve-2026-42250.patch` is upstream's commit 35d122a3, which lets `bzip2recover` handle one block less, so that it stays inside its tables. The `cert` job runs `libc.mjs` on the published 1.0.8-7, which fails with `bzip2recover.wasm compares the block count with BZ_MAX_HANDLED_BLOCKS - 1 (bzip2recover-cve-2026-42250.patch)`.

bzip2 is also built with Emscripten 6.0.9 and its libc now, through `scripts/emscripten-6-env.sh`. The spec's other rows pass on 1.0.8-7: they cover the new libc and that `bzip2recover` still gets every block of a file back.
