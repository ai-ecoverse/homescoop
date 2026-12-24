# Negative proof (file)

**Date:** 2026-10-09
No patches. Not in `scripts/ci-certified.json`.

## Empty wasm

With `bin/file.wasm` truncated to 0 bytes, the checklist fails at the first
`file` (slicc-kernel 1.23.0, Node entry):

```
CompileError: WebAssembly.compile(): BufferSource argument is empty
```

## Known-bad build: no libbz2 / liblzma

`build.sh` with `--disable-bzlib --disable-xzlib` (built locally, not
committed) fails at `file -z data.bz2`. Without the library, file falls back
to running an external bzip2, which the wasm realm cannot do:

```
'ERROR:[bzip2: Cannot vfork, Function not implemented] (bzip2 compressed data, block size = 900k)\n'
```

## Spec non-vacuous

Every description and MIME type is compared exactly; the regexes are only for
zip (the date field) and the gzip original-size suffix. An early fixture,
`xz me`, came out as "MGR bitmap" inside the xz, which shows that `-z`
really decompresses and re-runs the magic. The published 5.46.0-2 also
passes, so the rebuild shows no regression on these cases.

## 5.46.0-6: attested build inputs (homescoop#864; 2026-10-17)

5.46.0-6 changes only the build inputs. Each is now a version with provenance: wasm-zlib 1.3.1-4 (was the unattested 1.3.1-2), wasm-bzip2 1.0.8-4 (was 1.0.8-3), and wasm-xz 5.8.4-2 (was the unattested 5.8.1-1). The THIRD-PARTY-NOTICES entry follows liblzma to 5.8.4; COPYING and COPYING.0BSD have the same sha256 at v5.8.4. The cert kernel is 1.110.1 (certified), and the bash and coreutils pins are 5.3.0-19 and 9.12.0-9.

The file code is unchanged, so the published 5.46.0-5 passes `checklist.mjs` too, and the planted negatives above still stand. This build passes `checklist.mjs` on 1.110.1 under users enforce: every type, `-z` through zlib, libbz2 and liblzma, and glue by path.

## 5.46.0-7: no DWARF, no build paths (homescoop#908; 2026-10-17)

`node scripts/check-no-debug.mjs file` (host-run's #908 check) fails on the published 5.46.0-6: 2 file(s) ship 1,437,359 bytes of DWARF.

The published 5.46.0-6 also has 23 occurrence(s) of the CI build directory `/tmp/homescoop-work` in bin/file.wasm, lib/libmagic.a (`__FILE__` strings and DWARF), so the bytes depend on where it was built.

5.46.0-7 is built with `-ffile-prefix-map` (the checkout as `/src`, WORK as `/build`, PREFIX as `/prefix`), and host-run strips every wasm module, archive and object with `llvm-objcopy --strip-debug`. The name section stays, and check-no-debug asserts that no other section is lost. The package code is unchanged, so its specs pass on 5.46.0-6 too; the negative is the #908 check.

## 5.46.0-8: the cert under users enforce (homescoop#819; 2026-10-18)

5.46.0-8 changes no code or build input. The bump exists because ladder-pr rebuilds the package for the cert change, and publish refuses same-version drift (#982). Until now cert/meta.json had no `"users"`, so ladder-pr booted the kernel with its default user mode, and the published 5.46.0-7 was certified that way. cert-coverage.test.mjs's #819 allowlist names file for exactly that. With `"users": "enforce"` the specs run with the kernel's credentials enforced. The same specs passed under enforce in #960's cert review, on the cert kernel and on slicc-kernel 1.122.2.

## 5.46.0-9: the shim's posix_spawnp searches PATH (slicc-kernel#1165, homescoop#1264; 2026-10-19)

5.46.0-9 links the updated `shims/slicc/slicc_spawn.c`. `posix_spawnp` was plain `posix_spawn`; it now searches PATH as execvp does. A candidate that isn't an executable regular file is skipped, and a bare name that isn't found anywhere still goes to the kernel catalog. On #1264, npm-parity found that the build differs from the published 5.46.0-8 in lib/libmagic.a, so this is a packaging bump. The package's own code is unchanged. The behaviour test is coreutils' `cert/spawnp-path.mjs` (`timeout`, the shim's one Emscripten caller that a cert drives).

## 5.46.0-10: shim drift (homescoop#1491; 2026-10-20)

5.46.0-10 links the updated `shims/slicc`: a failed posix_spawn `open()` file action returns its errno (#1302), an empty `envp` stays empty, getaddrinfo reads `/etc/hosts` first (#580), `slicc-env.js` builds the environment from the kernel's values only, and on kernels that don't answer uname(2) the node name comes from `/etc/hostname`, `HOSTNAME`, then `slicc`. On #1491, npm-parity found that the build differs from the published 5.46.0-9 in `THIRD-PARTY-NOTICES.md`, `bin/file` and `lib/libmagic.a`, so this is a packaging bump. The package's own code is unchanged. `THIRD-PARTY-NOTICES.md` also gains the slicc-shims section that every wasm linking the shims now carries (homescoop#1388). The behaviour tests are `shims/slicc/test`'s spawn, resolve and uname tests.

## 5.46.0-11: shim drift, posix_spawn marks dup'd stdio slots (homescoop#2369; 2026-12-04)

5.46.0-11 links the updated `shims/slicc/slicc_spawn.c`. After the `[target, source]` pairs for fds above 2, `posix_spawn` now sends one pair `[n, source]` for each stdio slot whose last file action is a dup2, so the kernel can tell `adddup2(n, n)` from an untouched close-on-exec fd (slicc-kernel#2460 reads it). The stdio array is unchanged, and older kernels skip the pairs. On #2371, npm-parity found that the build differs from the published 5.46.0-10 in `lib/libmagic.a` (its nested `libslicc-cli.a`; every other member is the same), so this is a packaging bump. The package's own code is unchanged. The behaviour tests are `shims/slicc/test/spawn.test.mjs`'s close-on-exec cases, which fail with the old shim.

## cert/users.mjs: file as a user (homescoop#1842, #1169; 2026-12-21)

This is cert-only coverage, so the published 5.46.0-11 passes the new rows: `users.mjs` and `checklist.mjs` pass on the cert kernel, slicc-kernel 1.110.1, with users enforce, and `users.mjs` also passes on the dev pin, 1.205.9. 1.110.1 has users (>= 1.57.0), so the cert kernel stays.

How each row fails:

- **file, file -i, file - and file -E as cone in its 0700 home.** With `--users off`, cone's home is 0755 and the row fails: `cone: stat -c %a %u:%g %n /home/cone run.sh … : stdout` (`755 1000:1000 /home/cone`, not `700`). The MAGIC row checks that cone can still read the package's root-owned database: a one-line break, root's `chmod 600` on `magic.mgc`, fails with ``cone: file run.sh data.json utf8.txt mod.wasm empty: rc=1 stderr=file: cannot read magic file `/node_modules/@ai-ecoverse/wasm-file/share/misc/magic.mgc' (Permission denied) (Permission denied)``. Native file 5.46 prints the same for a mode 000 magic file.
- **root's /root/secret and 0600 /tmp/rootonly.** With `--users off` and the owner rows left out, cone's file reads root's file: `/root/secret: POSIX shell script, ASCII text executable`, not `cannot open … (Permission denied)`.

The expected bytes are native file 5.46, built from the recipe's tarball (sha256 checked) with its own magic.mgc, run as a non-root user. In a mode 000 directory a file is ``cannot open `…' (Permission denied)``, rc 0, and with -E ``ERROR: cannot stat `…' (Permission denied)``, rc 1. A file it can stat but not read or write is `regular file, no read permission`.

## Rebuilt and compared (homescoop#1842, #808; 2026-12-21)

file is off `scripts/reproducible-pending.json`, so ladder-build's `rebuild` job builds it a second time from another directory, WORK and user, and `reproducible` compares the two `package.tgz`. No `same_path:` and no `reproducible:` key: the default (the whole tarball, from a different path) applies. On #2745, `host-build (file)` and `rebuild (file)` (from `/home/runner/work/homescoop-rebuild/homescoop`, WORK `/tmp/homescoop-rebuild-work`) both gave `package.tgz` sha256 `7f54731ae3082c8997bfa2a453724b888fde17861ca76a968dabea67ea7019c5`, and npm-parity found it byte-identical to the published 5.46.0-11, so nothing publishes. `reproducible (file)` is the check: it fails when the two tarballs differ. The published 5.46.0-8 to 5.46.0-11 have the same `share/misc/magic.mgc` and `bin/file.wasm` bytes, and their `lib/libmagic.a` differ only in the nested `libslicc-cli.a` (the shim drift of -9, -10 and -11), with no build path in any file. The program, the recipe and the build are unchanged, so the specs are too.

## 5.48.0-1: file 5.48 and zlib 1.4 (2026-12-22)

The published 5.46.0-11 fails `checklist.mjs` and `users.mjs` at `file --version`, and with that row left out at the first wasm description. Native file 5.46 and 5.48 on the same fixtures differ in these rows:

| row | 5.46 | 5.48 |
| --- | --- | --- |
| `file mod.wasm` | `WebAssembly (wasm) binary module version 0x1 (MVP)` | `WebAssembly (wasm) binary version 0x1 (MVP module)` |
| `file --mime-type mod.wasm` | `application/wasm` | `application/octet-stream` |
| `file --extension mod.wasm` | `wasm` | `???` |
| `file comp.wasm` (a component) | `WebAssembly (wasm) binary module version 0x1000d` | `WebAssembly (wasm) binary version 0x1000d (component)` |
| `file --mime-type comp.wasm` | `application/octet-stream` | `application/wasm` |
| `file -b -z data.gz` | `ASCII text (gzip compressed data, from Unix)` | `ASCII text (gzip compressed data, from Unix, original size modulo 2^32 8)` |
| `cat arch.zip \| file -b -` | `data` | `Zip archive data, …` |

The MIME type and extension of a module are upstream's bug, shipped as it is: in `magic/Magdir/webassembly`, `!:mime` and `!:ext` belong to the line above them, which is now the component's. The rows for them fail once upstream fixes it.

## 5.48.0-2: musl's current regcomp, liblzma 5.8.5 (2026-12-22)

5.48.0-2 uses musl's current regcomp, and the published 5.48.0-1 the one from Emscripten 4.0.23's libc. The build tells them apart in file.wasm. `scripts/musl-regcomp.sh check` on the published 5.48.0-1 fails:

```text
musl-regcomp: FAIL file.wasm: musl current regcomp 0 time(s), want 1; Emscripten libc regcomp 1 time(s), want 0
```

`cert/regex.mjs` passes on both. It guards regex tests that must not change, so it has no `negatives` row.

`cert/compressed.mjs` against 5.48.0-1 is a `negatives` row in `cert/meta.json`. The `file -z` rows pass there, and the last one fails: THIRD-PARTY-NOTICES.md names liblzma 5.8.4, not 5.8.5. wasm-bzip2 1.0.8-7 has the same `libbz2.a` as 1.0.8-4, byte for byte.

## 5.48.0-3: a current Emscripten and libc (2026-12-23)

file is built with Emscripten 6.0.9 and its libc, through `scripts/emscripten-6-env.sh`. The `cert` job runs `libc.mjs` on the published 5.48.0-2, which fails with `musl-qsort: FAIL bin/file.wasm: … current qsort 0 time(s), want 1`. The spec's other rows pass there: they cover the new libc.

File prints a magic file's local dates in TZ, through `shims/slicc/em6/slicc_tz.c`. The published 5.48.0-2 uses Emscripten's `localtime()`, which ignores `TZ` and takes the browser's time zone: `timezone.mjs` fails there with `TZ='Asia/Tokyo': …`, or already at `TZ='UTC'` in a browser with another time zone.
