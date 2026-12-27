# Negative proof (zip)

## 3.0.0-4 (homescoop#582, #608)

**Date:** 2026-10-16, slicc-kernel 1.94.0, users enforce, the same setup as below. 3.0.0-4 passes every spec and `cert/noshell/`.

unzip carries 27 of Debian unzip 6.0-31's `debian/patches`, verbatim, as `unzip-debian-NN-<name>.patch`, where NN is the patch's place in Debian's `series`. They come from `unzip_6.0-31.debian.tar.xz`, sha256 `d7dc23f5254c6711dc05f467e70236cfd50a7931001c6152904474b19f295c38`. They apply in that order to `unzip_6.0.orig.tar.gz` with no fuzz:
- the security fixes;
- `05` and `17`, which `32` needs in order to apply;
- since 3.0.0-9 (#652), the functional fixes `04` (handle-pkware-verification-bit), `21` (fix-warning-messages-on-big-files) and `29` (handle-windows-zip64-files).

Left out: the branding, man page, zipgrep, build-date (we pin `SOURCE_DATE_EPOCH`) and build-only patches. Debian's `28` (CVE-2022-0529/0530) replaces 3.0.0-3's trimmed copy, and `unzip-escape-bound.patch` is rebuilt on top of it. `unzip-unipath-short.patch` is ours.

`hostile.mjs` (`--soft`) on the published 3.0.0-3 fails every case below except the prefixed archive. `roundtrip.mjs` fails its zipinfo lines with `zipinfo: command not found`, rc 127 (#608).

Each patch below was taken out of the 3.0.0-4 recipe, the rebuild run with the others applied:

| Patch | Case, without the patch |
| --- | --- |
| `08` allow-greater-hostver-values | `hostver 10.0: unzip -Z version column` fails |
| `11` CVE-2014-8141 | no build: `28` needs it. 3.0.0-3: `unzip -l` rc 0 with no corrupt-field warning, `unzip -d` rc 2 |
| `14` CVE-2015-7696 | passes: `16` covers the case. Ablation |
| `16` fix-integer-underflow-csiz-decrypted | encrypted entry: rc 3, no "invalid compressed data", a wrapped size (`-t` and `-d`) |
| `18` CVE-2014-9913 | `unzip -v lists method UnkFFFF` fails |
| `19` CVE-2016-9844 | `unzip -Z lists method FFFF` fails |
| `23` CVE-2019-13232 (overlapped entries) | no build: `24` and `26` need it. 3.0.0-3: rc 1, and `b.txt` is written |
| `24` CVE-2019-13232 (misplaced central directory) | the prefixed-archive case passes with and without it. Ablation; the case is kept as a regression check |
| `unzip-unipath-short` | `short Unicode Path: no Unicode Path warning` fails, twice |

**Ablation only.** Each of these has no case of its own: no deterministic, observable outcome in this build, or the code isn't compiled.
- `05` fix-uid-gid-handling and `32` CAN-2026-2034440: mostly under `IZ_HAVE_UXUIDGID`, which this build doesn't define. `05` and `17` are there for `32` to apply.
- `06` initialize-the-symlink-flag, `07` increase-size-of-cfactorstr.
- `09` CVE-2014-8139, `10` CVE-2014-8140, `12` CVE-2014-9636.
- `15` CVE-2015-7697 and `25` (bzip2): bzip2 support is not compiled in.
- `20` CVE-2018-1000035 (the password prompt).
- `22` and `26`: CVE-2019-13232 follow-ups, under the overlapped-entries case together with `23`.
- `33` CAN-2026-2034443, `34` CAN-2026-2034442.
- `28` CVE-2022-0529/0530 runs under `utf8.mjs`'s `unzip -U` passes (see 3.0.0-3).

## 3.0.0-3 (homescoop#570, CVE-2022-0529/0530)

**Date:** 2026-10-16, slicc-kernel 1.94.0, users enforce, with the same setup as 3.0.0-2 below.

3.0.0-2's `UNICODE_SUPPORT` (#431) turned on unzip 6.0's Unicode name code. 3.0.0-3 fixes three problems in it:

- **CVE-2022-0529/0530.** Debian's fix (unzip 6.0-31, `cve-2022-0529-and-cve-2022-0530.patch`) is carried as `unzip-cve-2022-0529-0530.patch`, without its two `getZip64Data` hunks, which depend on Debian's CVE-2014-8141 patch. `utf8.mjs`'s `unzip -U` pass runs that code (below).
- **#570's new case.** unzip took a Unicode Path extra field even when it isn't UTF-8, and then couldn't create the file. 3.0.0-1 ignored the field.
- **The `-U` arm that fix missed** (`unzip-escape-bound.patch`, below).

The 3.0.0-3 recipe, rebuilt without `unzip-unipath-utf8.patch` (every other patch applied), fails only `utf8.mjs` (`--soft`). Its entry `n.txt` has a Unicode Path field holding `ff c0 80 ed a0 80 2e`. These are the first failures; the `-U` ones follow, below:

```
FAIL utf8.mjs:27#5 | unzip -l shows n.txt
FAIL utf8.mjs:31   | unzip -d: rc 50
                     error:  cannot create out/�����.
                             Illegal byte sequence
FAIL utf8.mjs:34#5 | out/n.txt: cat: out/n.txt: No such file or directory
```

The published 3.0.0-2 (`d212c879…`) fails the same way. 3.0.0-3 extracts `out/n.txt` with its bytes, and every spec and `cert/noshell/` pass.

**`unzip -U` (homescoop#583).** `-U` escapes every non-ASCII name (`#L01f600.txt`) through `utf8_to_local_string` → `wide_to_local_string`, the code with CVE-2022-0529/0530 in it. `utf8.mjs` runs `unzip -U -l` and `unzip -U -d` on `esc.zip`, which holds:
- a CP437 name with a Unicode Path field that isn't UTF-8;
- `e.txt` with a Unicode Path of `😀.txt`;
- `café.txt` (bit 11).

| Build | `utf8.mjs` lines 53–63 (`-U`) |
| --- | --- |
| 3.0.0-3 | pass |
| without `unzip-cve-2022-0529-0530.patch` | pass: the UTF-8 check drops the field before it reaches that code |
| without `unzip-unipath-utf8.patch` | `unzip -U -l: rc 2` and `-U -d: rc 2`, `error: Unicode filename corrupt.` (the CVE fix catching the bad field), but no `RuntimeError` |
| neither (the published 3.0.0-2) | also `RuntimeError: memory access out of bounds`, rc 70, for both |

**`unzip -U` of 31-bit characters (`unzip-escape-bound.patch`, Codex P1 on #579).** unzip still decodes 5- and 6-byte UTF-8 sequences. With `-U`, each becomes a 10-byte `#L7fffffff`, but `wide_to_local_string()` reserved 8 bytes an escape (`MAX_ESCAPE_BYTES`), and its `-U` arm appended with `strcat()`: Debian's CVE-2022-0529 fix bounded only the other arm. `utf8.mjs`'s `six.zip` holds a bit-11 name of 24 such sequences (`fd bf bf bf bf bf`) and `ok.txt`. The 3.0.0-3 recipe without this patch (every other patch applied), and the published 3.0.0-2, fail only lines 77–83:

```
FAIL utf8.mjs:77 | unzip -U -l six.zip: rc 70   (RuntimeError: memory access out of bounds)
FAIL utf8.mjs:79 | unzip -U -l shows every 31-bit character as #L7fffffff
FAIL utf8.mjs:81 | unzip -U -d six.zip: rc 70
```

With it, both list and extract `w#L7fffffff…#L7fffffff.txt` (24 escapes) and `ok.txt` with their bytes.

## 3.0.0-2 (homescoop#431, #432, #439, #440, #441)

**Date:** 2026-10-16, slicc-kernel 1.94.0 (`cert/meta.json`, users enforce), wasm-bash 5.3.0-18 and wasm-coreutils 9.12.0-7 installed for `cert/*.mjs`, nothing but wasm-zip for `cert/noshell/`. Local builds (macOS arm64, emsdk 4.0.23, `bash scripts/host-run.sh zip`): the 3.0.0-2 tarball passes every spec and `cert/noshell/`, also on slicc-kernel 1.100.4.

### Each patch removed

The 3.0.0-2 recipe, rebuilt with one patch left out (the other three applied):

| Left out | Fails | How |
| --- | --- | --- |
| `zip-split-copy.patch` | `split.mjs` | `unzip -tq of the merged 1m split: rc 2`, `error:  invalid compressed data to inflate r.bin` |
| `zip-stdout-seek.patch` | `stdout.mjs` | `unzip -t file.zip: rc 2`, `warning [file.zip]:  128 extra bytes at beginning or within zipfile` |
| `zip-test-failed-fclose.patch` | `ztest.mjs` | `zip -T -TT false: rc 70`, `test of bad.zip FAILED` then `Aborted(native code called abort())` |
| `zip-test-spawn.patch` | `ztest.mjs`, `noshell/ztest.mjs` | `zip -T "it's $HOME.zip": rc 8` with `sh: -c: line 1: unexpected EOF while looking for matching '''`; with no shell, `zip -T: rc 8` |

Every other spec passes in each of these builds.

### The published 3.0.0-1, and main's build.sh

`@ai-ecoverse/wasm-zip@3.0.0-1` (npm) and main's build.sh with only unzip's link line fixed (`LF2`, so it builds after #459; no patches, no Unicode flags, no `SOURCE_DATE_EPOCH`) fail the same specs. `roundtrip.mjs` passes on both.

- `options.mjs`: `zip -v lists UNICODE_SUPPORT`. With `--soft` also: unzip has no `UNICODE_SUPPORT` or `MBCS-support`, and both print `Compiled ... on Sep 28 2026.` (3.0.0-1) or the day of the build (`on Oct 16 2026.`) instead of `on Apr 20 2009.` (#441).
- `utf8.mjs`: `unzip -l shows café.txt`. It lists `caf??.txt`, `??n??/??????.txt`, and the CP437 name with a Unicode Path extra field as `na?ve.txt`. `--soft` shows the rest:
  - `out/naïve.txt: No such file or directory`. unzip ignores the extra field and creates the CP437 name, which isn't UTF-8: Emscripten logs `Invalid UTF-8 leading byte 0x0000008b`, and the file gets a mangled name;
  - `naïve.txt: UTF-8 flag (bit 11) 0 !== 2048`, the same for `ü/` and `ü/名.txt`.
  - The UTF-8-flagged names do extract under their names with their bytes. On this kernel the "Is a directory" failure of #431 (slicc-kernel#756) does not reproduce, with these builds or with 3.0.0-1.
- `stdout.mjs`: `unzip -t file.zip: rc 2`, `128 extra bytes at beginning or within zipfile` (#439).
- `split.mjs`: `unzip -tq of the merged 1m split: rc 2`, `invalid compressed data to inflate r.bin` (#440).
- `ztest.mjs`:
  - 3.0.0-1: `zip -T: rc 70`, `unzip pipe error: Function not implemented`, then `RuntimeError: null function`;
  - main's build: `zip -T -TT false: rc 70`;
  - main's build without a shell (`cert/noshell/`): `zip -T: rc 8`, `unzip pipe error: No such file or directory` (#432).

### Empty wasm

```
browser-cert: FAIL packages/zip/cert/options.mjs (crash at packages/zip/cert/options.mjs:3)
Error: Error: WebAssembly.compile(): BufferSource argument is empty
browser-cert: FAIL packages/zip/cert/roundtrip.mjs (crash at packages/zip/cert/roundtrip.mjs:10)
browser-cert: FAIL packages/zip/cert/split.mjs
browser-cert: FAIL packages/zip/cert/stdout.mjs
browser-cert: FAIL packages/zip/cert/utf8.mjs (crash at packages/zip/cert/utf8.mjs:21)
browser-cert: FAIL packages/zip/cert/ztest.mjs (crash at packages/zip/cert/ztest.mjs:15)
prove-negative: ok — cert failed on bad zip tarball (status 1)
```

### The causes

- **#439** is Emscripten's libc, not the kernel. Its `stdout` FILE has a seek hook that returns 0 and moves nothing (`__emscripten_stdout_seek` in `musl/src/stdio/stdout.c`). So zip's `is_seekable()` takes any stdout for a seekable file, a pipe too. Each local header "rewritten" after its data then lands at the end of the stream. `lseek(1, …)` through the kernel is right: EINVAL on a file at 0, ESPIPE on a pipe. The patch writes through `fdopen(1)`, whose seek is `lseek`.
- **#440** is upstream zip 3.0, and macOS's `/usr/bin/zip` 3.0 does the same: `zip -s 64k` then `zip -s 0 --out` corrupts the archive there too. `bfcopy()` opens the next split only when a read sees EOF. When an entry's bytes on a split end exactly on a 16 KiB read (`CBSZ`), the next read returns 0 and the copy stops short. That happens on every middle split of a 1m or 64k split. The parts zip -s writes in seven match macOS's byte for byte, apart from the timestamps and owner ids, and macOS's zip -s 0 of seven's parts fails the same way.
- **#432**: zip -T ran `unzip -v` with `popen()` and `unzip -t -qq 'name'` with `system()`, both through `/bin/sh`. Without a shell that fails, and a name with a quote breaks the command line even with one. The patch spawns unzip with an argv. A failed test then crashed: `bfwrite()` keeps the output in `current_local_file`, and `ziperr()` closed it a second time (upstream).

## 3.0.0-1 (#429)

**Date:** 2026-10-15, slicc-kernel 1.94.0 (users enforce), against the ladder-pr artifact of #429 (`host-zip-pr429`, package.tgz sha256 `0ea3f809cf92d606d5a5297207be068a6f22b683baac39e3cf1f5168cb01e54b`, version 3.0.0-1). This is the first cert/ for zip (homescoop#426), so zip isn't in `scripts/ci-certified.json`.

### Empty wasm

```
browser-cert: FAIL packages/zip/cert/options.mjs (crash at packages/zip/cert/options.mjs:3)
Error: Error: WebAssembly.compile(): BufferSource argument is empty
browser-cert: FAIL packages/zip/cert/roundtrip.mjs (crash at packages/zip/cert/roundtrip.mjs:10)
Error: Error: WebAssembly.compile(): BufferSource argument is empty
prove-negative: ok — cert failed on bad zip tarball (status 1)
```

### The build before #429

main's `build.sh` (at 57e6ab5d … bd70917c) builds nothing:

```
unix/unix.c:11:10: fatal error: 'zip.h' file not found
```

With only `-I.` added, unzip doesn't compile under clang 22: `call to undeclared function 'isatty'` and `'unlink'`, from `unzip.c` and `fileio.c`.

With `-I.` and the unzip fixes, but without zip's configure-equivalent flags (`-DLARGE_FILE_SUPPORT -DZIP64_SUPPORT …`), the package builds, and both specs fail at zip's first run:

```
browser-cert: FAIL packages/zip/cert/options.mjs
AssertionError [ERR_ASSERTION]: zip -v: rc 19
browser-cert: FAIL packages/zip/cert/roundtrip.mjs
AssertionError [ERR_ASSERTION]: zip -r: rc 19
zip error: Not supported (uzoff_t not same size as zoff_t)
```

### The specs aren't vacuous

- `options.mjs`: `zip -v` and `unzip -v` must name Zip 3.0 and UnZip 6.00 and list LARGE_FILE_SUPPORT, ZIP64_SUPPORT and the rest of the published 3.0.0-1's options. A build without the flags fails, as shown above.
- `roundtrip.mjs` runs as the user cone (users enforce):
  - `zip -r` compresses a tree with a nested dir and a 64 KiB file;
  - `unzip -l` must list every entry with the 65536 size;
  - `unzip -t` must report no errors;
  - `unzip -p` must return the exact bytes;
  - `unzip -d` must extract identical files;
  - a missing archive must give rc 9 and `cannot find or open`.

## 3.0.0-6: the inherited-ignore and flock shims (homescoop#973, #947; 2026-10-17)

3.0.0-6 links the updated `shims/slicc` (#960). A `constructor(101)` in `slicc_signals.c` seeds `SIG_IGN` for each signal the kernel's `sliccKernel.sigInherited()` reports; on a kernel without the hook it changes nothing. A strong `flock()` in `slicc_libc_gaps.c` goes through the `env.__syscall_flock` import, which answers 0 without the kernel half (slicc-kernel#967 and #968). The built wasm now imports `env.slicc_sig_inherited_js`, and `env.__syscall_flock` where the program calls `flock`. The published 3.0.0-5 imports neither, so on a hooked kernel it can't see an inherited ignore, and its `flock` never conflicts. The program code is unchanged, and the specs pass on 3.0.0-5 as well. The build also gets #908's prefix maps and DWARF strip.

## 3.0.0-6: unzip silently renames entries whose names aren't UTF-8 (homescoop#602)

`cert/badnames.mjs` against the published 3.0.0-6 (slicc-kernel 1.94.0, users enforce, as cone, 2026-10-18) fails:

```text
browser-cert: FAIL packages/zip/cert/badnames.mjs
AssertionError [ERR_ASSERTION]: rc 0, but an entry was written under another name: ["caf鮴xt","n","ok.txt","rep1.txt","rep��xt"]
```

- **`rep\xff1.txt`** became `rep1.txt`: `mapname()` drops 0xff (`unzip-mapname-keep-ff.patch`).
- **The other names:** went through the glue's lossy `UTF8ToString`, which replaces or eats the bytes after an invalid lead byte (`slicc-strict-paths.js`).

3.0.0-7 exits 50 and names each refused entry ("Illegal byte sequence"), out/ holds only `ok.txt`, and every other spec passes. With only `slicc-strict-paths.js`, `rep\xff1.txt` was still written as `rep1.txt`, so both changes are needed.

## 3.0.0-8: the shim's posix_spawnp searches PATH (slicc-kernel#1165, homescoop#1264; 2026-10-19)

3.0.0-8 links the updated `shims/slicc/slicc_spawn.c`. `posix_spawnp` was plain `posix_spawn`; it now searches PATH as execvp does. A candidate that isn't an executable regular file is skipped, and a bare name that isn't found anywhere still goes to the kernel catalog. On #1264, npm-parity found that the build differs from the published 3.0.0-7 in bin/zip and bin/zip.wasm, so this is a packaging bump. The package's own code is unchanged. The behaviour test is coreutils' `cert/spawnp-path.mjs` (`timeout`, the shim's one Emscripten caller that a cert drives).

## 3.0.0-8: a Windows zip64 archive (locator total disks 0) is rejected (homescoop#652)

`cert/zip64.mjs` against the published 3.0.0-8 (slicc-kernel 1.94.0, users enforce, 2026-10-20) fails:

```text
browser-cert: FAIL packages/zip/cert/zip64.mjs
AssertionError [ERR_ASSERTION]: unzip -t of a zip64 archive whose locator says 0 total disks: rc 2
```

macOS's unzip 6.0 without Debian's `29` does the same on that archive ("reported length of central directory is -76 bytes too long", rc 2). With total disks 1 it passes everywhere. 3.0.0-9 carries `unzip-debian-29-handle-windows-zip64-files.patch` and passes every spec. `04` and `21` have no case here: 21 needs an archive past 2^40 bytes, and 04's bit only changes how external attributes are read.

## 3.0.0-10: shim drift (homescoop#1491; 2026-10-20)

3.0.0-10 links the updated `shims/slicc`: a failed posix_spawn `open()` file action returns its errno (#1302), an empty `envp` stays empty, getaddrinfo reads `/etc/hosts` first (#580), `slicc-env.js` builds the environment from the kernel's values only, and on kernels that don't answer uname(2) the node name comes from `/etc/hostname`, `HOSTNAME`, then `slicc`. On #1491, npm-parity found that the build differs from the published 3.0.0-9 in `THIRD-PARTY-NOTICES.md`, `bin/unzip`, `bin/zip` and `bin/zip.wasm`, so this is a packaging bump. The package's own code is unchanged. `THIRD-PARTY-NOTICES.md` also gains the slicc-shims section that every wasm linking the shims now carries (homescoop#1388). The behaviour tests are `shims/slicc/test`'s spawn, resolve and uname tests.

## 3.0.0-10: PKWARE verification bit (homescoop#1401), the escape mode (#1224), directory and symlink names (#1174)

- **`cert/pkbit.mjs`** against the published 3.0.0-10 fails on `pk.txt`: a Unix-made entry with internal attribute bit 2 and a stored 0755 is extracted with mode 000, because Debian's `04` keeps only the low byte of the external attributes, and the owner can't read it (#1401's repro: `stat -c %a` gives 0, `cat: Permission denied`). 3.0.0-11's `unzip-pkbit-mode.patch` sends such an entry through unzip's DOS branch: 0666 (0444 read-only) less the umask. The upper bytes are never read as a mode, so a setuid bit or a symlink type there has no effect, and an entry without the bit keeps its stored mode.
- **`cert/badnames.mjs`** against 3.0.0-10 fails at the first `unzip -%`: unzip doesn't know the option and prints its usage, rc 10. The default refusal (rc 50) and the #1174 cases (a `d\xff/` directory component, a `t\xe9` symlink target, `-j`) pass on 3.0.0-10 too: they pin behaviour 3.0.0-7 introduced, and 3.0.0-6 wrote `d/x.txt` and a mangled link (#1174). 3.0.0-11's `unzip-utf8-escape.patch` adds `-%`.

## 3.0.0-12: shim drift, posix_spawn marks dup'd stdio slots (homescoop#2369; 2026-12-04)

3.0.0-12 links the updated `shims/slicc/slicc_spawn.c`. After the `[target, source]` pairs for fds above 2, `posix_spawn` now sends one pair `[n, source]` for each stdio slot whose last file action is a dup2, so the kernel can tell `adddup2(n, n)` from an untouched close-on-exec fd (slicc-kernel#2460 reads it). The stdio array is unchanged, and older kernels skip the pairs. On #2371, npm-parity found that the build differs from the published 3.0.0-11 in `bin/zip.wasm`, so this is a packaging bump. The package's own code is unchanged. The behaviour tests are `shims/slicc/test/spawn.test.mjs`'s close-on-exec cases, which fail with the old shim.

## 3.0.0-13: CVE-2021-4217 in unzip (homescoop#2848); a current Emscripten and libc (2026-12-23)

`unzip-ubuntu-cve-2021-4217.patch` is the fix from Ubuntu's unzip 6.0-29ubuntu1. The `cert` job runs `hostile.mjs` on the published 3.0.0-12, which fails at the first new case:

- **An entry with a Unicode Path and no name.** 3.0.0-12 takes the checksum of the missing name from address 0, finds an empty string there and lists the entry as `uni.txt`. On other systems that is the crash the CVE describes. 3.0.0-13 leaves the field out.
- **An extra field longer than the file.** 3.0.0-12 goes on with memory it never filled: `unzip -t` says `t.txt OK` and then ends with rc 51. 3.0.0-13 says `bad extra field length (central)`, rc 2.

zip and unzip are built with Emscripten 6.0.9 and its libc, through `scripts/emscripten-6-env.sh`. `libc.mjs` fails on 3.0.0-12 with `musl-qsort: FAIL bin/zip.wasm: … current qsort 0 time(s), want 1`.

## 3.0.0-14: names from Windows archives, and TZ (2026-12-27)

`windows.mjs` on the published 3.0.0-13: FAIL at its first row. `unzip` of an archive with `M\x81ller.txt` (CP850, no UTF-8 flag) exits 50 with `Illegal byte sequence`, and the file is missing. cert/meta.json's `negatives` runs it on CI. `badnames.mjs` has the old behaviour under `--%`.
