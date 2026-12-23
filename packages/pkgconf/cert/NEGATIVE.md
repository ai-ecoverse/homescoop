# Negative proof (pkgconf)

**Date:** 2026-10-07, updated 2026-10-16 for pkgconf 3.0.9-1
No SLICC patches on this package.

## Empty wasm

`prove-negative.mjs --package pkgconf` → FAIL (`WebAssembly.compile(): BufferSource argument is empty`).

## Wrong-output case (in-spec)

`cert/pc.mjs` requires `--modversion homescoop-cert` → `9.9.9` from a staged
`.pc`, and a missing package must exit non-zero.

`cert/cli.mjs` stages a `.pc` set shaped like the wasix/emscripten dev
packages (zlib, libpng16 with `Requires.private`, OpenSSL's `openssl`,
`libssl`, `libcrypto`, a relocatable `.pc` on `${pcfiledir}`) and checks the
exact output of `--modversion`, `--exists` with constraints, `--cflags`,
`--libs`, `--static`, `--*-only-*`, `--variable`, `--define-variable` and
`PKG_CONFIG_SYSROOT_DIR`, through `pkg-config` and `pkgconf`. Its first
check is that `--version` prints the manifest's `homescoop.upstream`.

## The old version: `@ai-ecoverse/wasm-pkgconf@2.5.1-1`

`run.mjs --package pkgconf --tarball ai-ecoverse-wasm-pkgconf-2.5.1-1.tgz
--users enforce --soft --spec cli.mjs` (slicc-kernel 1.94.0, the published
tarball from npm): 74 cases pass (every 2.5.1 output the spec pins is
unchanged in 3.0.9), and the spec fails on the four pkgconf 3 checks (five cases):

| line | check | 2.5.1-1 |
| --- | --- | --- |
| 173 | `--variable=prefix zlib libpng16` → `/opt/wasm /opt/wasm` | `/opt/wasm` (first module only) |
| 174 | `PKG_CONFIG_ZLIB_PREFIX=/env --variable=prefix zlib` → `/env` | `/opt/wasm` (no per-module override) |
| 175 | `--newlines --cflags --libs zlib` | exit 1, `pkgconf: unknown option -- newlines` |
| 176 | `--cflags conflict zlib` fails on `Conflicts: zlib < 2` | exit 0, prints `-I/opt/wasm/include` |

Line 175 fails twice (the exit status and the output). Line 177,
`PKG_CONFIG_IGNORE_CONFLICTS=1`, is the escape hatch and passes on 2.5.1-1
too. Without `--soft` the run stops at line 173
(`+ '/opt/wasm' - '/opt/wasm /opt/wasm'`).

## Traversal depth (homescoop#532, 3.0.9-2; 2026-10-16)

`run.mjs --package pkgconf --spec depth.mjs --kernel @ai-ecoverse/slicc-kernel@1.108.4` with the published `@ai-ecoverse/wasm-pkgconf@2.5.1-1`: FAIL, `pkg-config --libs d0: the default traversal depth is 256 levels: -ld257 -ld258 -ld259 (260 flags)`, because 2.5.1 follows the whole chain. The published 3.0.9-1 passes, and so does 3.0.9-2, which has the same bytes and adds the README note. The spec pins upstream's behaviour; it isn't patched.

## 3.0.9-4: the inherited-ignore and flock shims (homescoop#973, #947; 2026-10-17)

3.0.9-4 links the updated `shims/slicc` (#960). A `constructor(101)` in `slicc_signals.c` seeds `SIG_IGN` for each signal the kernel's `sliccKernel.sigInherited()` reports; on a kernel without the hook it changes nothing. A strong `flock()` in `slicc_libc_gaps.c` goes through the `env.__syscall_flock` import, which answers 0 without the kernel half (slicc-kernel#967 and #968). The built wasm now imports `env.slicc_sig_inherited_js`, and `env.__syscall_flock` where the program calls `flock`. The published 3.0.9-3 imports neither, so on a hooked kernel it can't see an inherited ignore, and its `flock` never conflicts. The program code is unchanged, and the specs pass on 3.0.9-3 as well. The build also gets #908's prefix maps and DWARF strip.

## 3.0.9-5: shim drift (homescoop#1491; 2026-10-20)

3.0.9-5 links the updated `shims/slicc`: a failed posix_spawn `open()` file action returns its errno (#1302), an empty `envp` stays empty, getaddrinfo reads `/etc/hosts` first (#580), `slicc-env.js` builds the environment from the kernel's values only, and on kernels that don't answer uname(2) the node name comes from `/etc/hostname`, `HOSTNAME`, then `slicc`. On #1491, npm-parity found that the build differs from the published 3.0.9-4 in `THIRD-PARTY-NOTICES.md` and `bin/pkgconf`, so this is a packaging bump. The package's own code is unchanged. `THIRD-PARTY-NOTICES.md` also gains the slicc-shims section that every wasm linking the shims now carries (homescoop#1388). The behaviour tests are `shims/slicc/test`'s spawn, resolve and uname tests.

## 3.0.11's hardening fixes (homescoop#2208; 2026-12-18)

pkgconf 3.0.11 has two upstream security fixes, and the package carries no patch for either. `cert/requires-path.mjs` pins GHSA-qcp5-98c5-hvh7 (upstream commit c11eea3d1f, "libpkgconf: pkg: only allow paths to pc(5) files in queries"): a module name that comes from a `.pc` file may no longer be a path. `cert/selfref.mjs` pins GHSA-fr7f-m8jv-4qcm (upstream commit fd5a4e0931, "libpkgconf: bytecode: limit the size of a variable redefined in terms of itself"): a redefinition whose spliced bytecode would pass 64KB is refused with a warning, and the variable keeps its previous definition. The fixtures are upstream's regression tests (d0f47a983c: `tests/lib-path-requires/`; cd06b78b4b: `tests/lib1/variable-self-reference-growth.pc`), plus a `.pc` that requires itself by its absolute path, one with the path in `Requires.private`, and the growth file with 12 redefinitions instead of 3. The growth files also get `Cflags: -DX=${x}`. The expected outputs are what a native build of the 3.0.11 tarball prints, and what the published 3.0.11-1 prints in the kernel.

The package isn't rebuilt, so these specs run on the published tarballs: `run.mjs --package pkgconf --tarball <tgz> --users enforce` on slicc-kernel 1.205.2 (the devDependencies pin).

- `@ai-ecoverse/wasm-pkgconf@3.0.11-1`: every spec passes, the new two included.
- `@ai-ecoverse/wasm-pkgconf@3.0.10-1`, `--spec requires-path.mjs --spec selfref.mjs`: both fail on their first new row. requires-path.mjs: `pkg-config --cflags self (PKG_CONFIG_PATH=/home/pr/self): a path in Requires is refused, exit 1, got exit 0 and "-DSELF\n"`. selfref.mjs: `pkg-config --validate variable-self-reference-growth` prints `warning: truncating very long variable to 64KB` and `warning: unable to parse field 'Cflags' into an argument vector` instead of the two refusals.

With `--soft`, row by row on 3.0.10-1:

| row | 3.0.11-1 | 3.0.10-1 |
| --- | --- | --- |
| `--cflags /home/pr/outside/hidden.pc hidden-sibling`, `--modversion /home/pr/outside/hidden.pc`, `--modversion self` | `-DHIDDEN -DHIDDEN_SIBLING`, `1`, `1` | the same (paths given on the command line) |
| `--cflags self`, `--cflags /home/pr/self/self.pc` (`Requires: /home/pr/self/self.pc`) | exit 1 | exit 0, `-DSELF` |
| `--cflags traversal` (`Requires: ../outside/hidden`) | exit 1 | exit 0, `-DHIDDEN` |
| `--exists traversal` | exit 1, silent | exit 0 |
| `--libs private` (`Requires.private: ../outside/hidden`) | exit 1 | exit 0, `-lprivate` |
| `--cflags file` (`Requires: ${pcfiledir}/../outside/hidden.pc hidden-sibling`) | exit 1, both modules not found | exit 0, `-DHIDDEN -DHIDDEN_SIBLING`: the path put `outside/` on the search path |
| `--cflags alias` (`Requires: /alias ./alias`) | exit 1, `/alias` and `./alias` not found | no answer in 120 s (`Runtime.evaluate: no answer in 120000 ms`), the recursion upstream's NEWS describes |
| `--validate` on the growth files | 2 and 11 refusal warnings | the truncation and Cflags warnings |
| `--variable=x` | 1024 characters | 65534 characters, cut at the 64KB evaluation limit |
| `--cflags` | `-DX=` and the 1024 characters | an empty line |

`alias` comes last in requires-path.mjs, so a run without `--soft` stops before it on a version without the fix.

## 3.0.11-2: a current Emscripten and libc (2026-12-23)

pkgconf is built with Emscripten 6.0.9 and its libc, through `scripts/emscripten-6-env.sh`. The `cert` job runs `libc.mjs` on the published 3.0.11-1, which fails with `THIRD-PARTY-NOTICES.md names Emscripten 4.0.23, not 6.0.9`. The spec's other rows pass there: they cover the new libc.
