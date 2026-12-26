# Negative proof (git)

**Date:** 2026-10-07  
No SLICC patches on this package.


## Users: 2.55.0-13 and slicc-kernel 1.44.0 (H1, homescoop#207)

- **2.55.0-13** (a repack of -11's bytes): `git var GIT_AUTHOR_IDENT` with only `user.email` set fails with `fatal: unable to auto-detect name (got 'Unknown')` as root and as `cone`, since getpwuid found nobody.
- **This build on slicc-kernel 1.44.0:**
  - the author is `root` / `cone`;
  - but root's own `~/repo` is "dubious": 1.44.0 reports every file as uid 1000 and root is uid 0, so git refuses it (`fatal: detected dubious ownership`; `git config` in it: `fatal: not in a git directory`).
  - The kernel's fix (stat owner = the caller's euid/egid) is what `cert/users.mjs` runs on.

## Empty wasm

`prove-negative.mjs --package git` → FAIL (`WebAssembly.compile(): BufferSource argument is empty`).

## Wrong-output case (in-spec)

`cert/checklist.mjs` asserts clone/show after push yields
`homescoop-git-cert\n`, then after fetch/merge `homescoop-git-cert-2\n`.

## Tailnet names (2.55.0-11, homescoop#139)

`cert/tailnet.mjs` against the published 2.55.0-10 (socket shim without the
kernel resolver), slicc-kernel 1.28.0 with the fake uplink:

```
ls-remote rc=128 stderr=fatal: unable to access 'http://peer.tail1234.ts.net:8080/repo.git/': Could not resolve: peer.tail1234.ts.net:8080
```

## Own hostname to the uplink (2.55.0-11 before #149)

The first 2.55.0-11 build (7501856b…, #140's shim) fails the local-workflow
case: the clone's default ident resolves the hostname through the uplink.

```
AssertionError: a local git workflow asked the uplink
+ [ { family: 4, name: 'emscripten' } ]
```

## 2.55.0-17: the inherited-ignore and flock shims (homescoop#973, #947; 2026-10-17)

2.55.0-17 links the updated `shims/slicc` (#960). A `constructor(101)` in `slicc_signals.c` seeds `SIG_IGN` for each signal the kernel's `sliccKernel.sigInherited()` reports; on a kernel without the hook it changes nothing. A strong `flock()` in `slicc_libc_gaps.c` goes through the `env.__syscall_flock` import, which answers 0 without the kernel half (slicc-kernel#967 and #968). The built wasm now imports `env.slicc_sig_inherited_js`, and `env.__syscall_flock` where the program calls `flock`. The published 2.55.0-16 imports neither, so on a hooked kernel it can't see an inherited ignore, and its `flock` never conflicts. The program code is unchanged, and the specs pass on 2.55.0-16 as well. The build also gets #908's prefix maps and DWARF strip.

## 2.55.0-17: the burn-down rows (homescoop#887, #903, #912)

`cert/burndown.mjs` (`--soft`) against the published 2.55.0-17 (slicc-kernel 1.132.1, users enforce, 2026-10-20) fails 4 of its 10 assertions:
- **engines** is `>=1.47.1`. On kernels before 1.57.0, every file stats as the caller's, so `safe.directory` never fires (#887).
- **dependencies** have no `@ai-ecoverse/wasm-sed`, which `git-sh-setup` (`git submodule` and the other shell subcommands) runs (#903).
- **`git clone --local`** dies:

  ```text
  fatal: failed to create link 'c2/.git/objects/3b/e22be7…': Too many links
  ```

  The OPFS root has no hard links, and upstream copies only when `--local` wasn't given (#912).

2.55.0-18 passes it, and every other spec. It has `engines >=1.130.2` (wasm-bash 5.3.0-22's floor), depends on wasm-sed 4.10.0-5, and carries `clone-local-no-hardlinks.patch`.

## 2.55.0-19: shim drift (homescoop#1491; 2026-10-20)

2.55.0-19 links the updated `shims/slicc`: a failed posix_spawn `open()` file action returns its errno (#1302), an empty `envp` stays empty, getaddrinfo reads `/etc/hosts` first (#580), `slicc-env.js` builds the environment from the kernel's values only, and on kernels that don't answer uname(2) the node name comes from `/etc/hostname`, `HOSTNAME`, then `slicc`. On #1491, npm-parity found that the build differs from the published 2.55.0-18 in `bin/git`, `bin/git-receive-pack`, `bin/git-receive-pack.wasm`, `bin/git-remote-http`, `bin/git-remote-http.wasm` and more, so this is a packaging bump. The package's own code is unchanged. The behaviour tests are `shims/slicc/test`'s spawn, resolve and uname tests.

## 2.55.0-20: build paths and the read-only clone (homescoop#1008, #1432; 2026-10-21)

`cert/paths.mjs` against the published 2.55.0-19 fails: 7 of its 18 wasm name the CI build directory through Mbed TLS's `__FILE__` strings, which came in with wasm-curl 8.22.0-6's `libmbedtls.a`:

```text
bin/git-remote-http.wasm: homescoop-work/mbedtls-3.6.5/library/ssl_misc.h
bin/git-remote-https.wasm: homescoop-work/mbedtls-3.6.5/library/ssl_misc.h
libexec/git-core/git-http-fetch.wasm: homescoop-work/mbedtls-3.6.5/library/ssl_misc.h
libexec/git-core/git-remote-ftp.wasm: homescoop-work/mbedtls-3.6.5/library/ssl_misc.h
libexec/git-core/git-remote-ftps.wasm: homescoop-work/mbedtls-3.6.5/library/ssl_misc.h
libexec/git-core/git-remote-http.wasm: homescoop-work/mbedtls-3.6.5/library/ssl_misc.h
libexec/git-core/git-remote-https.wasm: homescoop-work/mbedtls-3.6.5/library/ssl_misc.h
```

wasm-curl 8.22.0-9's archives name none, and 2.55.0-20 links them. build.sh now refuses a build path in any staged wasm, not only `git.wasm`. `cert/clone-ro.mjs` is coverage (#1432): 2.55.0-18 and -19 pass it too.

## 2.55.0-21: the cross-tab README and https (homescoop#952, #1432; 2026-10-22)

2.55.0-21 is a packaging -N: only the README (which ships in the tarball) changes. `cert/tabs.mjs` against the published 2.55.0-20 (slicc-kernel 1.132.1, users enforce) fails 6 of its 10 assertions, every README row:

```text
tabs.mjs:6: README: slicc-kernel#949 is fixed since 1.120.1, so no "until #949 is fixed" line (homescoop#952)
tabs.mjs:7: README: the cross-process lock floor
tabs.mjs:8: README: the cross-tab lock floor
tabs.mjs:9: README: cross-tab coherence (homescoop#952)
tabs.mjs:10: README: cross-tab opens
tabs.mjs:11: README: one process per repository on older kernels
```

Its `index.lock` row passes on 2.55.0-20 too. `cert/https.mjs` is coverage (#1432): 2.55.0-20 passes it as well.

## 2.55.0-22: bash and sed as peers (bios#939; 2026-10-23)

`cert/peers.mjs` against the published 2.55.0-20 fails its first assertion:

```text
dependencies names homescoop command packages, so npm nests its own copy under wasm-git whenever the user's top-level version differs (bios#939): {"@ai-ecoverse/wasm-sed":"4.10.0-6","@ai-ecoverse/wasm-bash":"5.3.0-23"}
```

`npm install` (npm 11.20.0) of the published 2.55.0-20 next to top-level wasm-bash 5.3.0-22 and wasm-sed 4.10.0-5 nests a second copy of each:

```text
+-- @ai-ecoverse/wasm-bash@5.3.0-22
+-- @ai-ecoverse/wasm-git@2.55.0-20
| +-- @ai-ecoverse/wasm-bash@5.3.0-23
| `-- @ai-ecoverse/wasm-sed@4.10.0-6
`-- @ai-ecoverse/wasm-sed@4.10.0-5
```

2.55.0-22's manifest next to the same versions, and next to today's latest (wasm-bash 5.3.0-23, wasm-sed 4.10.0-6, wasm-coreutils 9.12.0-15), has none (`deduped`); installed alone, npm adds the latest wasm-bash and wasm-sed. A floor range was ruled out: a peer `>=1.0.0-5` against an installed `1.1.0-1` gives `ERESOLVE unable to resolve dependency tree`, while `"*"` dedupes it.

## 2.55.0-23: pnpm add -g in the README (homescoop#2432; 2026-12-07)

A packaging-only repack of 2.55.0-22: README.md is the only new file. 2.55.0-22's README says `ipk install @ai-ecoverse/wasm-git` alone doesn't bring bash and sed; `ipk` is SLICC 6's installer. `scripts/test/package-readme-claims.test.mjs` against it: **FAIL**, `git: README says "ipk install @ai-ecoverse/wasm-git": ipk is SLICC 6; SLICC 7 installs with pnpm add -g`. 2.55.0-23's README adds bash and sed with git in one `pnpm add -g`, and the test passes.

## 2.55.1-1: upstream's security release (homescoop#2800; 2026-12-22)

2.55.1 fixes CVE-2026-111760, CVE-2026-113408, CVE-2026-114466, CVE-2026-114467, CVE-2026-114469 and CVE-2026-105437. A full build. The published 2.55.0-23 fails the four new specs, and the `cert` job runs that half (`negatives` in `meta.json`):

| Spec | First row that fails on 2.55.0-23 |
| --- | --- |
| `pathlen.mjs` | `git add refuses a path longer than index.maxPathLen` |
| `refnames.mjs` | `git ls-remote drops names that no ref can have` |
| `fast-import.mjs` | `git fast-import refuses "option git export-pack-edges=edges.list" in its input` |
| `limits.mjs` | `git apply refuses a binary patch by the size it names` |

## 2.56.1-1: git 2.56 on the emscripten 6.0.9 tree (homescoop#2800, #2788, #2810; 2026-12-22)

2.56.1 with wasm-curl 8.24.0-1 (Mbed TLS 3.6.8) and wasm-zlib 1.4.0-1. The published 2.55.1-1 fails `new256.mjs` at its first row, `git -h of a command exits 0`: 2.55 exits 129. It also fails `digest.mjs` at `git can't log in where Digest SHA-512-256 is the only offer`: curl 8.22 had its own SHA-512/256. The `cert` job runs both (`negatives` in `meta.json`). `workflow.mjs`, `terminal.mjs` and `gzip.mjs` are coverage for the new toolchain and libraries.

## 2.98.0-1: git 2.98 (2026-12-28)

2.98.0 with wasm-curl 8.24.0-2 and wasm-zlib 1.4.0-1. The published 2.56.1-1 fails the three new specs, and the `cert` job runs that half (`negatives` in `meta.json`):

| Spec | First row that fails on 2.56.1-1 |
| --- | --- |
| `new298.mjs` | `git var takes several names`: 2.56 takes one and exits 129 |
| `timezone.mjs` | `a commit has the offset of TZ`: 2.56.1-1 always uses the browser's time zone |
| `orphans.mjs` | `a wasm that no program of the package loads: libexec/git-core/git.wasm` |
