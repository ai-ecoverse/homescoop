# Negative proof (wasm-binutils)

## 2.47.0-5: wasm modules with DataCount and Tag sections (homescoop#646; 2026-10-17)

Runs: slicc-kernel 1.110.1, users enforce, `scripts/browser-cert/run.mjs` with this PR's specs, and wasm-bash 5.3.0-19 and wasm-coreutils 9.12.0-9 installed.

- **The published 2.47.0-4** passes `checklist.mjs` and fails `wasm.mjs`. The MVP module reads fine. The first module with a DataCount section (id 12) is refused:
  ```
  browser-cert: FAIL packages/binutils/cert/wasm.mjs
  AssertionError [ERR_ASSERTION]: size -A on a module with a DataCount section (12): rc=3 size: datacount.wasm: file format not recognized
  ```
  The same happens to the Tag module (13) and to Emscripten's own bash.wasm (sections 1-7, 9, 12, 10, 11, 0): BFD's `wasm-module.c` names ids 1-11 only and gives up on the rest.
- **This build (2.47.0-5, with `wasm-datacount-tag.patch`)** passes both specs. `size -A` lists `.wasm.datacount` and `.wasm.tag`, and bash.wasm's import, datacount, code and data sections. The Berkeley table prints zeros, since no wasm section is allocated text, data or bss. An unknown id (14) is still `file format not recognized`.

## 2.47.0-6: no DWARF, no build paths (homescoop#908; 2026-10-17)

The published 2.47.0-5 also has 90 occurrence(s) of the CI build directory `/tmp/homescoop-work` in bin/size.wasm, bin/strings.wasm, bin/readelf.wasm (`__FILE__` strings and DWARF), so the bytes depend on where it was built.

2.47.0-6 is built with `-ffile-prefix-map` (the checkout as `/src`, WORK as `/build`, PREFIX as `/prefix`), and host-run strips every wasm module, archive and object with `llvm-objcopy --strip-debug`. The name section stays, and check-no-debug asserts that no other section is lost. The package code is unchanged, so its specs pass on 2.47.0-5 too; the negative is the #908 check.

## 2.47.0-7: the cert under users enforce (homescoop#819; 2026-10-18)

2.47.0-7 changes no code or build input. The bump exists because ladder-pr rebuilds the package for the cert change, and publish refuses same-version drift (#982). Until now cert/meta.json had no `"users"`, so ladder-pr booted the kernel with its default user mode, and the published 2.47.0-6 was certified that way. cert-coverage.test.mjs's #819 allowlist names binutils for exactly that. With `"users": "enforce"` the specs run with the kernel's credentials enforced. The same specs passed under enforce in #960's cert review, on the cert kernel and on slicc-kernel 1.122.2.

## 2.47.0-8: shim drift (homescoop#1491; 2026-10-20)

2.47.0-8 links the updated `shims/slicc`: a failed posix_spawn `open()` file action returns its errno (#1302), an empty `envp` stays empty, getaddrinfo reads `/etc/hosts` first (#580), `slicc-env.js` builds the environment from the kernel's values only, and on kernels that don't answer uname(2) the node name comes from `/etc/hostname`, `HOSTNAME`, then `slicc`. On #1491, npm-parity found that the build differs from the published 2.47.0-7 in `THIRD-PARTY-NOTICES.md`, `bin/readelf`, `bin/size` and `bin/strings`, so this is a packaging bump. The package's own code is unchanged. `THIRD-PARTY-NOTICES.md` also gains the slicc-shims section that every wasm linking the shims now carries (homescoop#1388). The behaviour tests are `shims/slicc/test`'s spawn, resolve and uname tests.

## cert/users.mjs: binutils as a user (homescoop#819, #1168; 2026-12-21)

This is cert-only coverage, so the published 2.47.0-8 passes the new rows: `users.mjs`, `checklist.mjs` and `wasm.mjs` pass on the cert kernel, slicc-kernel 1.110.1, with users enforce, and `users.mjs` also passes on the dev pin, 1.205.9. 1.110.1 has users (>= 1.57.0), so the cert kernel stays.

How each row fails:

- **strings, size -A and readelf -h as cone in its 0700 home.** With `--users off`, cone's home is 0755 and the row fails: `cone: stat -c "%a %u:%g %n" "$HOME" x86.o arm.o mixed.bin: stdout` (`755 1000:1000 /home/cone`, not `700`). Each output is compared byte for byte: a one-line break, `sizeA('arm.o', 24, 90)`, fails with `cone: size -A arm.o: stdout` (`.text 44`, not `24`).
- **Redirects into /etc.** With `--users off` and the home row left out, cone's redirect works: `cone: strings mixed.bin > /etc/homescoop-strings: rc=0` (0 !== 1).
- **root's 0600 /root/x86.o.** With `--users off` and the rows before it left out, cone's strings reads it: `cone: strings /root/x86.o: rc=0` (0 !== 1).

The expected bytes are native GNU binutils 2.47 (Homebrew's build of the 2.47 release), run as a non-root user. A redirect into the host's root-owned /etc gives `bash: line 1: /etc/homescoop-strings: Permission denied`, rc 1, with bash 5.3. A file in a mode 000 directory gives `strings: Warning: could not locate '…'.  reason: Permission denied`, the same from size, and `readelf: Error: Could not locate '…'.  System error message: Permission denied`, each rc 1.

## 2.47.0-9: a current Emscripten and libc (2026-12-23)

strings, size and readelf are built with Emscripten 6.0.9 and its libc, through `scripts/emscripten-6-env.sh`. The `cert` job runs `libc.mjs` on the published 2.47.0-8, which fails with `musl-qsort: FAIL bin/strings.wasm: … current qsort 0 time(s), want 1`.

`build.sh` passes `ac_cv_build` and `ac_cv_target` to the top-level configure. This tree's `emconfigure` presets both, and a preset value wins over `--target`: with `wasm32-unknown-emscripten` as the target, configure leaves out bfd, and there is nothing to build.
