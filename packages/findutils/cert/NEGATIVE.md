# Negative proof (findutils)

## No credential library, no passwd (published 4.11.0-1, homescoop#459)

4.11.0-1 was linked before the slicc shims carried process credentials and names (homescoop#207). Its `find.wasm` and `xargs.wasm` don't import `slicc_cred_js` or export `slicc_cred_euid`, and the glue doesn't name `slicc_cred_js`, so slicc-kernel treats them as built without the credential ABI. `scripts/check-slicc-cred.mjs` refuses that tarball with 6 problems: both wasm, both as commands, and both glues.

`users.mjs` against 4.11.0-1 on slicc-kernel 1.94.0 and 1.97.0 (Node entry, users `enforce`, 2026-10-16): FAIL. Here `r` is root's file and `c` is chowned 1000:1000; `stat` from coreutils 9.12.0-7 shows `0:0 r` and `1000:1000 c`.

```text
find . -type f -user root    rc=1  find: invalid user name or UID argument to -user: ‘root’
find . -type f -uid 0        ./r
find . -type f -user cone    rc=1  find: invalid user name or UID argument to -user: ‘cone’
find . -type f -printf "%u:%g %U:%G %p\n"
                             1000:1000 1000:1000 ./c
                             0:0 0:0 ./r
find . -type f -nouser       ./c ./r
```

On the Node entry the numeric owners come through. In the wasm realm, the Kernel Coordinator's scan saw every file as 1000:1000 (the kernel's legacy owner for builds without `slicc_cred_js`), so `-user root` and `-uid 0` matched nothing. 4.11.0-2 passes `users.mjs` on both kernels.

## 4.11.0-4: no DWARF, no build paths (homescoop#908; 2026-10-17)

`node scripts/check-no-debug.mjs findutils` (host-run's #908 check) fails on the published 4.11.0-3: 2 file(s) ship 1,830,414 bytes of DWARF.

The published 4.11.0-3 also has 6 occurrence(s) of the CI build directory `/tmp/homescoop-work` in bin/xargs.wasm, bin/find.wasm (`__FILE__` strings and DWARF), so the bytes depend on where it was built.

4.11.0-4 is built with `-ffile-prefix-map` (the checkout as `/src`, WORK as `/build`, PREFIX as `/prefix`), and host-run strips every wasm module, archive and object with `llvm-objcopy --strip-debug`. The name section stays, and check-no-debug asserts that no other section is lost. The package code is unchanged, so its specs pass on 4.11.0-3 too; the negative is the #908 check.

## 4.11.0-5: shim drift (homescoop#1491; 2026-10-20)

4.11.0-5 links the updated `shims/slicc`: a failed posix_spawn `open()` file action returns its errno (#1302), an empty `envp` stays empty, getaddrinfo reads `/etc/hosts` first (#580), `slicc-env.js` builds the environment from the kernel's values only, and on kernels that don't answer uname(2) the node name comes from `/etc/hostname`, `HOSTNAME`, then `slicc`. On #1491, npm-parity found that the build differs from the published 4.11.0-4 in `THIRD-PARTY-NOTICES.md`, `bin/find`, `bin/xargs` and `bin/xargs.wasm`, so this is a packaging bump. The package's own code is unchanged. `THIRD-PARTY-NOTICES.md` also gains the slicc-shims section that every wasm linking the shims now carries (homescoop#1388). The behaviour tests are `shims/slicc/test`'s spawn, resolve and uname tests.

## Rebuilt and compared (homescoop#1843, #808; 2026-12-22)

Through 4.11.0-5, findutils was on `scripts/reproducible-pending.json`, so `classify-touched-packages.mjs` left it out of `rebuild`, and ladder-build never built it a second time from another checkout, WORK directory and user name to compare the tarballs. #2766 took it off the list, and `scripts/test/reproducible-optin.test.mjs` names it among the recipes that must stay off; on a tree that still lists it, that test fails with `findutils is still in scripts/reproducible-pending.json`. There is no `same_path:` and no `reproducible:` key: the default (the whole tarball, from a different path) applies. The proof is #2750, whose `reproducible (findutils)` found host-build and rebuild byte-identical (sha256 151d1487…4202), the same bytes as the published 4.11.0-5 tarball. The program, the recipe and the build are unchanged, so the specs are too.

## 4.11.0-6: find's dates are in TZ; a current Emscripten and libc (2026-12-24)

Emscripten's `localtime()` uses the time zone of the computer and ignores `TZ`. The `cert` job runs `timezone.mjs` on the published 4.11.0-5, which fails at the first row, `TZ='UTC' find -printf`, wherever the computer isn't in UTC. On a computer in UTC it fails at the next one, `TZ='Asia/Tokyo'`. 4.11.0-6 links `shims/slicc/em6/slicc_tz.c`, as coreutils and diffutils do.

find and xargs are built with Emscripten 6.0.9 and its libc, through `scripts/emscripten-6-env.sh`. `libc.mjs` fails on 4.11.0-5 with `musl-qsort: FAIL bin/find.wasm: … current qsort 0 time(s), want 1`.
