# Negative: wasm-imagemagick 7.1.2-32-3

7.1.2-32-3 fails `checklist.mjs` at its first assertion: `magick -version` lists only `jng jp2 jpeg lcms png tiff` as built-in delegates, with no freetype, webp, xml or zlib. The `.pc` files that `homescoop_ensure_prefix_pcs` synthesized for wasm-zlib, wasm-libwebp and wasm-freetype said `Version: 0`, so configure's `libwebp >= 0.4.1` and `freetype2 >= 2.8.0` checks failed, and -2/-3 configured `--without-xml`.

## Resource policy (7.1.2-33-1)

`policy.mjs` against the published `@ai-ecoverse/wasm-imagemagick` 7.1.2-32-4, which ships upstream's open policy, fails at its
first check, before any large allocation (slicc-kernel 1.81.0, 2026-10-14):

```
browser-cert: FAIL packages/zzneg/cert/policy.mjs
AssertionError [ERR_ASSERTION]: default limits: Resource limits:
  Width: 8.38861MP
+   '8.38861MP',
+   '8.38861MP',
+   '8.58993GP',
+   '2GiB',
```

With that policy `magick -size 30000x30000 xc:white` would start allocating
a 900 MP pixel cache, which is what hung the tab. On 7.1.2-33-1 the same spec
refuses it in about 60 ms and the 81 MP canvas in about 50 ms.

## 7.1.2-34-1: disk pixel cache and in-place mogrify

Against the certified, unpublished 7.1.2-33-1 artifact of run 38603486003
(`host-imagemagick-pr330`, sha256 `c8b68b9cf7a9f628f492da46d367d3a787819d391d6c54714289a281aa24e94f`), slicc-kernel 1.81.0, 2026-10-15:

- mogrify.mjs fails (homescoop#353, fixed upstream in 7.1.2-34):

  ```
  AssertionError [ERR_ASSERTION]: mogrify in place: rc 1 mogrify: no encode delegate for this image format `' @ warning/constitute.c/WriteImage/1473.
  ```

- The time-bound resize fails at the first 48 MP case (homescoop#356: with
  disk 512MiB the pixel cache went to the browser's storage). With the
  limits check removed, so that the bound is what fails:

  ```
  AssertionError [ERR_ASSERTION]: magick -size 8064x6048 gradient:red-blue -resize 50% -quality 85 photo-48-50.jpg: no result within 30 s (pixel cache on disk? homescoop#356)
  ```

  The full policy.mjs fails earlier, at its limits table (768MiB/512MiB/512MiB
  instead of 1.5GiB/256MiB/0B). On 7.1.2-34-1 the same 48 MP resize takes
  about 2.5 s, and 12 MP about 0.6 s.

## 7.1.2-34-2: panoramas, relink kit

Against the published `@ai-ecoverse/wasm-imagemagick` 7.1.2-34-1 (npm
`latest`), slicc-kernel 1.81.0, `--users enforce`, 2026-10-16:

- policy.mjs fails at its limits table (`Width: 16000P` where 64000P is
  expected). Its homescoop#445 case alone (an 18000x3000 JPEG made with
  `magick-open`, then plain `identify -format` and `magick -resize`):

  ```
  identify -format: rc 1 "" identify: width or height exceeds limit `pano.jpg' (18000x3000) > (16000x16000) @ error/cache.c/OpenPixelCache/3813.
  magick pano.jpg -resize 2000x thumb.jpg: rc 1 magick: width or height exceeds limit `pano.jpg' (18000x3000) > (16000x16000) @ error/cache.c/OpenPixelCache/3813.
  AssertionError [ERR_ASSERTION]: identify -format pano.jpg: rc 1 identify: width or height exceeds limit `pano.jpg' (18000x3000) > (16000x16000) @ error/cache.c/OpenPixelCache/3813.
  ```

  The same binary with 7.1.2-34-2's `policy-tab.xml` in place of its
  `etc/ImageMagick-7/policy.xml` passes the whole policy.mjs (identify 0.3 s,
  thumbnail 1.1 s): the change is the policy, not the build.

- `cert/lib/relink-check.mjs` (homescoop#395):

  ```
  Error: ai-ecoverse-wasm-imagemagick-7.1.2-34-1.tgz has no share/imagemagick/relink/relink.sh (homescoop#395)
  ```

- relink-check's docs check (homescoop#564), on this PR's first build
  (README section "Licences and relinking (LGPL)", no `libslicc_cred.a`):

  ```
  Error: THIRD-PARTY-NOTICES.md cites README.md, Relinking, which has no such section
  ```

- relink-check's override case (Codex P2 on #545): its override directory
  also holds copies of `libslicc_cred.a` (named in `ldflags.txt`) and
  `libMagickCore-7.Q16HDRI.a`. On this PR's earlier `relink.sh`, which only
  took the delegate libraries from there:

  ```
  Error: relink.sh did not take libslicc_cred.a from .../override:
  ```

## 7.1.2-34-3: in-place WebP over 16383 px (homescoop#585)

inplace-webp.mjs against the published `@ai-ecoverse/wasm-imagemagick`
7.1.2-34-2 (npm `latest`), slicc-kernel 1.81.0, `--users enforce`,
2026-10-16. `magick w.webp -resize 200% w.webp` exits 1, but the input is gone:

```
browser-cert: FAIL packages/imagemagick/cert/inplace-webp.mjs
AssertionError [ERR_ASSERTION]: w.webp after the refused write (homescoop#585: truncated)
+ actual - expected

+ ''
```

webp-check-size-before-open.patch moves upstream's 16383 px check in
WriteWEBPImage before OpenBlob.

## 7.1.2-34-5: name section only, no kit (homescoop#593)

wasm-check.mjs against the local 7.1.2-34-4 build (2026-10-16):

```
Error: @ai-ecoverse/wasm-imagemagick: bin/magick.wasm has DWARF, .debug_loc 1916466, .debug_abbrev 220780, .debug_info 3201567, .debug_ranges 187294, .debug_str 511055, .debug_line 2618988, .debug_aranges 199 (homescoop#593: name section only)
```

Without DWARF the 7.1.2-34-4 tarball would still fail on `ships share/`.

## 7.1.2-34-7: attested delegate libraries (homescoop#864; 2026-10-17)

7.1.2-34-7 changes only the build inputs. They're now zlib 1.3.1-4, libjpeg-turbo 3.1.2-4, libpng 1.6.59-3, lcms2 2.19.1-3, libtiff 4.7.2-3, libwebp 1.6.0-3, openjpeg 2.5.3-1, freetype 2.13.3-3, libxml2 2.15.4-2, libiconv 1.19.0-2 and (heif, relink) libheif 1.23.6-4. Each is the attested latest. libwebp moves from upstream 1.5.0 to 1.6.0 and libiconv from 1.18 to 1.19, and the notices follow them.

The ImageMagick code is unchanged, so the negatives above still stand. The first ladder-pr run of homescoop#929 is a negative for its inputs too. With libwebp 1.6.0-2, whose `libwebp.pc` lacks libsharpyuv, the magick link failed with `undefined symbol: SharpYuvInit / SharpYuvGetConversionMatrix / SharpYuvConvert`. libwebp 1.6.0-3 (homescoop#930) fixes that, and the second run is green.

## 7.1.2-34-8: configure.xml without build paths (homescoop#937; 2026-10-17)

`cert/lib/wasm-check.mjs` against the published 7.1.2-34-7 fails:

```text
@ai-ecoverse/wasm-imagemagick: build paths in the tarball (homescoop#937):
  package/etc/ImageMagick-7/configure.xml: .homescoop-out
  package/etc/ImageMagick-7/configure.xml: /home/runner/work
  package/etc/ImageMagick-7-open/configure.xml: .homescoop-out
  …
```

The CFLAGS, LDFLAGS, LIBS, CC/CXX and DISTCHECK_CONFIG_FLAGS entries held the runner's checkout path (`…/.homescoop-out/prefix`) and its emsdk cache. In 34-8, build.sh rewrites them to `/prefix` and `/emsdk`, and the build fails if a build path is left. The local build passes wasm-check (darwin-arm64), with `LIBS … -L/prefix/lib/…` and `CC /emsdk/emscripten/emcc`.

## 7.1.2-34-9: no DWARF, no build paths (homescoop#908; 2026-10-17)

The release itself only adds the README note on writing `.heic`/`.avif` (homescoop#940). Its version moves with imagemagick-relink, whose kit archives are stripped in this wave. The published 34-8 has no DWARF and no build path, so it passes every spec, and the negatives above still stand.

## 7.1.2-34-9.1: failed writes keep the target, and mogrify -format over an existing target (homescoop#562, #624, #819; 2026-10-18)

- **#562 (write-temp-then-rename.patch).** `atomic-write.mjs` fails on the published 7.1.2-34-9:

  ```text
  AssertionError: orig.png changed after a failed write (homescoop#562: truncated or clobbered)
  ```

  With `-size 2000x1000 gradient: -limit memory 20MiB -limit map 0 -depth 8 orig.png`, -9 exits 1 with "cache resources exhausted". By then it has already replaced the existing 64x64 orig.png with a 2000x1000 one. With a larger image, the issue's repro, the result is a truncated file instead. -9.1 writes to `orig.png.xxxxxxxx~` and renames it over the target only after success, so the same command exits 1 and leaves orig.png byte-identical. The error message now names that temporary file.
- **#624 (mogrify-format-over-existing.patch).** `mogrify.mjs` fails on -9:

  ```text
  AssertionError: mogrify -format webp over an existing s.webp (homescoop#624)
  ```

  s.webp is `PNG 100 50`. mogrify's backup name `s.webp-xxxxxxxx~` names no format, so the input's encoder ran. -9.1 passes the -format explicitly.
- **#1244, #1245, #1207 (cert-review of the first 9.1 build).** The first version of write-temp-then-rename.patch applied to every coder, and that broke three things:
  - `-write mpr:orig` wrote and renamed an empty `orig.xxxxxxxx~` over a cwd file named `orig`, losing data, and lost the register.
  - A 0444 target was replaced by rename.
  - A HEIC write (no encoder) exited 0 and left a `HEIC:…~` file.

  The patch now takes the temp-and-rename path only for single-file raster coders that have an encoder. They are named by the target's extension or by the same explicit prefix. The target must be one the user may write. Everything else keeps upstream's direct write. `atomic-write.mjs` adds the mpr: and unknown-prefix rows, and the heif package's `atomic-write-users.mjs` adds the read-only and HEIC rows as a non-root user. The published -9 behaves the same on all four, so they're parity rows, and the first 9.1 build failed the mpr: one.
- **#819.** The cert now runs with `"users": "enforce"`, and every spec passes under it.

## 7.1.2-34-9.2: the burn-down (homescoop#561, #586, #679, #1206, #1208, #1258; 2026-10-20)

`defaults.mjs` runs each case below. The published 7.1.2-34-9.1, on slicc-kernel 1.110.1 under users enforce, gives:

| case | 7.1.2-34-9.1 | 7.1.2-34-9.2 |
|---|---|---|
| `label:hi`, `-annotate` without `-font` (#586) | rc 1: `unable to read font `'` | rc 0: Nimbus Sans as Helvetica (etc/fonts, type.xml) |
| `xc:red out.mpc` (#1208) | rc 1: `cache resources exhausted … unable to persist pixel cache` | rc 1: `not authorized by the security policy `MPC'`; magick-open writes and reads MPC |
| `identify rose:` (#679) | `4294967295:10.000` | `0:00.0xx` |
| `16000x3000 gradient: g16.jp2` (#561) | rc 1: `unable to encode image file` | rc 0, JP2 16000x3000 |

- **#679, the cause:** ImageMagick's timer prefers `CLOCK_MONOTONIC_RAW`. Emscripten's `clock_gettime` accepts only the four WASI clocks and returns EINVAL for it, so the `timespec` was left uninitialized. `timer-monotonic-emscripten.patch` uses `CLOCK_MONOTONIC` there and returns 0 on failure.
- **#561, the cause:** openjpeg encodes an untiled image as a single tile, and at 48 MP that no longer fits the 2 GiB wasm heap. `jp2-tile-large.patch` encodes images above 16 MP in 1024x1024 tiles unless `-extract` sets a tile size. 64 MP and up is refused by the tab policy's area limit as before (`cache resources exhausted`).
- **#1206:** fixed by the version scheme. 7.1.2-34-9.1 and this 9.2 sort above -9, per docs/versioning.md, and `npm-parity`/`sync-package-version` enforce it.
- **#1258** (a target another user owns is rewritten in place): its row is in wasm-imagemagick-heif's `atomic-write-users.mjs`, since that live pair has a shell for the second user. The patch is shared.

## 7.1.2-34-9.3: the delegate pins (2026-10-20)

A pin-only release, with no ImageMagick change. The delegates move to their npm `latest` builds: libpng 1.6.59-4, libwebp 1.6.0-4, libtiff 4.7.2-4, libxml2 2.15.4-3, lcms2 2.19.1-4, freetype 2.13.3-4 and libiconv 1.19.0-3, plus libheif 1.23.6-7 for the heif build and the kits. Those builds fixed #941 (build paths), #925 (libwebp.pc lacked `Requires: libsharpyuv`) and #970 (libheif's plugin directory named the build dir). Their own NEGATIVE.md entries hold the before and after. Here, every spec passes as on 9.2, and `magick.wasm` names no build path.

## 7.1.2-34-9.4: shim drift (homescoop#1491; 2026-10-20)

7.1.2-34-9.4 links the updated `shims/slicc`: a failed posix_spawn `open()` file action returns its errno (#1302), an empty `envp` stays empty, getaddrinfo reads `/etc/hosts` first (#580), `slicc-env.js` builds the environment from the kernel's values only, and on kernels that don't answer uname(2) the node name comes from `/etc/hostname`, `HOSTNAME`, then `slicc`. On #1491, npm-parity found that the build differs from the published 7.1.2-34-9.3 in `bin/magick` and `bin/magick.wasm`, so this is a packaging bump. The package's own code is unchanged. The behaviour tests are `shims/slicc/test`'s spawn, resolve and uname tests.

## 7.1.2-34-9.5: in-place mogrify keeps mode, group and owner; the gsfonts exception (homescoop#1381, #1382; 2026-10-21)

- **#1381 (mogrify-inplace-keep-mode-owner.patch, write-temp-then-rename.patch).** `mogrify-users.mjs` against the published 7.1.2-34-9.4, slicc-kernel 1.110.1, `--users enforce`, fails 6 of 11 assertions:

  | case | 7.1.2-34-9.4 | 7.1.2-34-9.5 |
  |---|---|---|
  | kim, `mogrify -resize 50%` over her own 0644 kim:users a.png and 0640 b.png | `kim kim 600`, `kim kim 600` | `kim users 644`, `kim kim 640` |
  | root, over kim's 0644 a.png and 0664 kim:users c.jpg | `root root 600`, `root root 600` | `kim users 644`, `kim users 664` |
  | kim, over root's 0666 w.png in a sticky /tmp/msk | rc 1, w.png unchanged, `w.png-df0894cd~` left behind | rc 0, resized, `root root 666`, no stray file |
  | kim, over root's 0666 w.png in an open /tmp/mop | `kim kim 600` | rc 0, resized, `root root 666` |
  | kim, a failing `magick … -depth 8` write over root's 0666 big.png | rc 1, big.png truncated (the #1258 in-place write) | rc 1, big.png byte-identical, `root root 666` |
  | kim, `mogrify` over a symlink l.png -> real.png (0640 kim:users) | the link replaced by a 0600 regular file | the link kept; real.png resized, `kim users 640` |

  A failed mogrify encode (`-limit memory 24MiB -limit map 0 -depth 8`, "cache resources exhausted") leaves kim's own file and root's file in both directories byte-identical on 9.5. 9.4 keeps the bytes there too (its backup is renamed only on success), so these are parity rows. Its row for root's file still fails, because the earlier sticky-dir backup is left in /tmp/msk.

  The cause: upstream mogrify writes the new image to a `<file>-xxxxxxxx~` backup that it creates 0600, owned by the caller, and renames it over the file. The first head of this PR (499b5a82) gave the backup the file's metadata and fell back to writing the file in place when it couldn't. The Grok review (review 5604380547) found that that fallback, like #1258's in-place write in write-temp-then-rename.patch, opens the file with `O_TRUNC` before the new image exists, so a failed encode destroyed the only copy. 9.5 never writes the target before the new image is complete:
  - `HomescoopPrepareReplace` (in constitute.c, used by both patches) gives the new temporary file the target's owner, group and mode (`fchown`, `fchmod` on the descriptor), and checks the result with `fstat`.
  - `HomescoopReplaceFile` renames the finished file over the target only if that held, the target is still the same inode (`lstat` dev/ino) and it has one link. Otherwise (another user's file as non-root, a group or mode that can't be set, a hard-linked file, a symlink) the finished image is copied into the target. The target is opened without `O_TRUNC` (and `O_NOFOLLOW` unless it was a symlink), its dev/ino is checked with `fstat`, and then it's `ftruncate`d to the new size.
- **#1382 (gsfonts' exception).** `cert/lib/wasm-check.mjs` against the published 7.1.2-34-9.4:

  ```text
  Error: @ai-ecoverse/wasm-imagemagick: etc/fonts has n019003l.pfb, n019004l.pfb, n019023l.pfb, n019024l.pfb but no README with gsfonts' font exception (homescoop#1382)
  ```

  9.5 ships gsfonts' README (which states the exception: "GPL with an exception that you can put these fonts in your own non-GPLed documents") as `etc/fonts/README` next to COPYING (GPL version 2), and the notice carries both. package.json `license` adds `GPL-2.0-only WITH Font-exception-2.0`, the nearest SPDX expression; README.md says the README's wording is the grant.

## 7.1.2-34-9.6: a failed write in a directory the caller can't write leaves the file (homescoop#1608; 2026-10-22)

`mogrify-users.mjs` against the published 7.1.2-34-9.5, slicc-kernel 1.110.1, `--users enforce`, fails at its new #1608 row. As kim, over root's 0666 big.png, big2.png and w.png in root's 0755 /tmp/rd:

```text
AssertionError [ERR_ASSERTION]: kim over root's 0666 files in root's 0755 /tmp/rd, where no temporary file can go beside the target (homescoop#1608): ...
mogrify: cache resources exhausted `/tmp/rd/big.png' @ error/cache.c/OpenPixelCache/4044.
mogrify: No IDATs written into file `/tmp/rd/big.png' @ error/png.c/MagickPNGError/1308.
magick: cache resources exhausted `/tmp/rd/big2.png' @ error/cache.c/OpenPixelCache/4044.
+ 'rc=1\nroot root 666\nrc=1\nroot root 666\nrc=0\n20 20\nroot root 666\nbig.png\nbig2.png\nw.png\n0\n'
- 'rc=1\nsame\nroot root 666\nrc=1\nsame\nroot root 666\nrc=0\n20 20\nroot root 666\nbig.png\nbig2.png\nw.png\n0\n'
```

| case | 7.1.2-34-9.5 | 7.1.2-34-9.6 |
|---|---|---|
| failed `mogrify -limit memory 24MiB -limit map 0 -depth 8` over big.png | rc 1, big.png truncated to 260 bytes ("No IDATs written") | rc 1, big.png byte-identical, `root root 666` |
| failed `magick … -depth 8` write over big2.png | rc 1, big2.png rewritten in place (cksum differs, 4512 bytes) | rc 1, byte-identical, `root root 666` |
| good `mogrify -resize 50%` over w.png | rc 0, 20 20, `root root 666` (written in place) | rc 0, 20 20, `root root 666` (encoded in $TMPDIR, copied in) |
| the failed `magick` write with `TMPDIR=/tmp/rd` (no temporary file possible anywhere) | rc 1, big2.png rewritten in place again | rc 1, byte-identical, "unable to create temporary file" |

The cause: write-temp-then-rename.patch (magick) and mogrify-inplace-keep-mode-owner.patch (mogrify) create their temporary file beside the target. In a directory the caller can't write, that `open` fails, and both fell back to upstream's direct write, which truncates the target before the encode. 9.6 then creates the temporary file in `$MAGICK_TEMPORARY_PATH`, `$TMPDIR` or `/tmp` (`HomescoopFallbackTemp`: `O_CREAT | O_EXCL | O_NOFOLLOW`, 0600) and always takes `HomescoopReplaceFile`'s copy path for it (the target opened without `O_TRUNC`, `fstat` dev/ino checked against the `lstat`/`stat` taken before the encode, `ftruncate` to the new size at the end), so the target is written only after a complete encode. If no temporary file can be created there either, the write is refused with "unable to create temporary file" (rc 1) before anything is encoded. A target that isn't a regular file (or a symlink to one) keeps upstream's direct write, as before.

## 7.1.2-34-9.7: mogrify goes on after a failed file, and the temporary file tries each directory (homescoop#1655, #1656; 2026-10-22)

Against the published `@ai-ecoverse/wasm-imagemagick` 7.1.2-34-9.6 (npm `latest`), slicc-kernel 1.110.1, `--users enforce`, both new rows fail.

- **#1655, `mogrify.mjs`.** `mogrify -resize 50% missing.png o1.png o2.png` exits 1 and reports only missing.png, and o1.png and o2.png are left as they were:

  ```text
  AssertionError [ERR_ASSERTION]: mogrify goes on after a missing first file: o1.png and o2.png resized (homescoop#1655): mogrify: unable to open image 'missing.png': No such file or directory @ error/blob.c/OpenBlob/3684.
  +   'PNG 40 20',
  +   'PNG 40 20'
  -   'PNG 20 10',
  -   'PNG 20 10'
  ```

  The cause: MogrifyImageCommand's `status` is cumulative (`status&=`), and every later file's rename of its finished temporary file runs only `if (status != MagickFalse)`, so after one failure each later file was encoded and then thrown away without a word (upstream behaviour). `mogrify-per-file-status.patch` starts each file with its own status: before a file is read, a failed status or a pending error is remembered for the exit code (`mogrify_failed`), the errors are printed (`CatchException`, which also clears the severity that write-temp-then-rename.patch checks), and the status is reset. Each failed file is reported where it fails, the rest are written, and the command still exits 1.

- **#1656, `mogrify-users.mjs`.** As kim in root's 0755 /tmp/rd, the good writes with `MAGICK_TEMPORARY_PATH=/nonexistent` (mogrify), `TMPDIR=/tmp/rd` (magick) and `MAGICK_TEMPORARY_PATH=/tmp/rd TMPDIR=/nonexistent` (mogrify) are all refused, though `/tmp` would take the temporary file:

  ```text
  AssertionError [ERR_ASSERTION]: with $MAGICK_TEMPORARY_PATH or $TMPDIR missing or unwritable, the temporary file goes to the next of $MAGICK_TEMPORARY_PATH, $TMPDIR, /tmp: ... (homescoop#1656): rc=1
  mogrify: unable to create temporary file `/tmp/rd/w.png': No such file or directory @ error/mogrify.c/MogrifyImageCommand/3971.
  magick: unable to create temporary file '/tmp/rd/w.png': Permission denied @ error/constitute.c/WriteImages/1986.
  mogrify: unable to create temporary file `/tmp/rd/w.png': Permission denied @ error/mogrify.c/MogrifyImageCommand/3971.
  + 'rc=1\nsame\nrc=1\n20 20\nroot root 666\nrc=1\n20 20\nroot root 666\nrc=1\n20 20\nroot root 666\n...'
  - 'rc=1\nsame\nrc=0\n10 10\nroot root 666\nrc=0\n5 5\nroot root 666\nrc=0\n10 10\nroot root 666\n...'
  ```

  The cause: 9.6's `HomescoopFallbackTemp` used only the first of `$MAGICK_TEMPORARY_PATH`, `$TMPDIR` and `/tmp` that was set. In 9.7 it tries each in turn (skipping unset, empty and repeated ones), and when none takes the file the refusal names each directory and its error: `unable to create temporary file '/tmp/rd/w.png': tried /nonexistent (No such file or directory), /tmp/rd (Permission denied), /tmp (Permission denied)`. The row that makes all three unwritable (as root, `chmod 755 /tmp` for the duration of one command, restored in a `finally`) also checks that the refused file doesn't stop the other files of the same mogrify.

- **Coverage rows (#1209, #1383).** kim's own 0600 file in /tmp/rd keeps `kim kim 600` (9.6 fails it, because `TMPDIR=/tmp/rd` was refused and the next file skipped); a two-frame GIF keeps both frames through mogrify and magick on the copy path; magick keeps kim's group `users` on her own 0640 file, and root's magick leaves it kim's; wasm-check.mjs finds no libheif plugin directory in `bin/magick.wasm`. The last three pass on 9.6 too (parity rows).

## OpenJPEG 2.5.4 (homescoop#1957)

7.1.2-34-9.7 reports JPEG-2000 (2.5.3) in magick -list format. The new assertion requires the linked OpenJPEG version 2.5.4 and rejects that published version.

The recipe pin moves to wasm-openjpeg@2.5.4-1 and the package is rebuilt, so the static link includes the opj_jp2_read_header error check from OpenJPEG 2.5.4.

Checked locally against the previous registry tarball: running its unmodified Emscripten glue under Node produced the output above, and the new cert assertion rejected that captured output. The assertion also accepts output with the required version. CI builds and certifies the replacement package.

## 7.1.2-35-1: upstream ImageMagick 7.1.2-35

Against the published `@ai-ecoverse/wasm-imagemagick` 7.1.2-34-9.8 (npm `latest`), `checklist.mjs` now reads `recipe.yaml`'s version and requires that exact string in `magick -version`. The published package still reports `Version: ImageMagick 7.1.2-34`, so the assertion fails. Upstream 7.1.2-35 also absorbs homescoop#624 (format-prefixed backup writes in mogrify), so `mogrify-format-over-existing.patch` is dropped; the OpenJPEG 2.5.4 pin from #1959 stays.

## 7.1.2-36-1: upstream ImageMagick 7.1.2-36 (homescoop#2218, #2217; 2026-11-24)

The negative is the head before the fix: Renovate's bump with the refreshed sha256 and version (f08dfeb4, ladder-build run 45267771646, kernel 1.110.1, users enforce). The published 7.1.2-35-1 passes the new rows, because each one checks behaviour that upstream 7.1.2-36 broke.

- **#2218, `read-errors.mjs`, and the file lists in `atomic-write.mjs` and `mogrify.mjs`.** Those two specs list the directory with `magick identify -format '%f\n' '*'`, and the directory holds `.keep`. On the head the listing stopped at `.keep`:

  ```text
  browser-cert: FAIL packages/imagemagick/cert/atomic-write.mjs
  AssertionError [ERR_ASSERTION]: no temporary file is left beside the target
  + []
  - [
  -   'orig.png'
  - ]
  browser-cert: FAIL packages/imagemagick/cert/mogrify.mjs
  AssertionError [ERR_ASSERTION]: no stray files:
    [
  +   ''
  -   'a.png',
  -   'b.jpg'
    ]
  ```

  No temporary file was left behind; the list was empty. Upstream 7.1.2-36 moved the "Coder generated an image despite an error" check in ReadImageInternal (MagickCore/constitute.c) from a log line to `return(DestroyImageList(image))`. It tests `exception->severity`, and identify (like montage, composite and compare) uses one exception for all of its inputs. Once `.keep` failed, every later image was decoded and then destroyed. That includes the scenes of `f%d.png[0-2]`, which ReadImages reads in a loop with one exception. The new `read-errors.mjs` rows are the same listing (`magick identify` and `identify` over `*`, which fail like the specs above), named files after a missing file and a non-image, and the scene range with `f1.png` missing. `read-own-errors.patch` renames upstream's function to ReadOneImage and calls it through a wrapper. When the caller's exception already holds an error, the read gets an exception of its own, which is then merged back with InheritException. Each read is judged by its own errors (upstream's check stays as it is for that read), and no earlier input's error drops it. Upstream didn't change where temporary files go: write-temp-then-rename.patch still writes `<target>.xxxxxxxx~` beside the target and renames it, and the 7.1.2-36 changes to AcquireUniqueFilename and GetPathTemplate don't touch that path. So the "no temporary file" and "no stray files" rows are kept unchanged and pass again with the listing fixed.

- **#2217, the errno, `read-errors.mjs` (and heif's `atomic-write-users.mjs`).** As a non-root user, a write over a 0444 file on the head reported:

  ```text
  magick: unable to open image 'ro.png': Invalid argument @ error/blob.c/OpenBlob/3727.
  ```

  7.1.2-35-1 reports `Permission denied`. OpenBlob calls IsPathAuthorized after the failed open and before ThrowFileException formats errno. In 7.1.2-36, IsRightsAuthorizedByName resolves the path's directory and the path with realpath on every path check (7.1.2-35 did so only when a path policy existed, and neither of our policies has one). In this build those calls leave EINVAL in errno, which replaces the open's EACCES (the head's message). `path-policy-keep-errno.patch` saves errno before those calls and restores it after them. The new rows check a refused write (dana's own 0444 `ro.png`) and a refused read (root's 0600 `sec.png`), each by a relative name. The write is the head's observed failure. The read goes through the same OpenBlob tail.

- **#2217, the policy list, `policy.mjs`.** On the head, `MAGICK_CONFIGURE_PATH=.../etc/ImageMagick-7-open magick -list policy` printed nothing:

  ```text
  AssertionError [ERR_ASSERTION]: The input did not match the regular expression /Path: \S*\/etc\/ImageMagick-7-open\/policy\.xml/. Input:

  ''
  ```

  In 7.1.2-36, GetPolicyInfoList skips policies without a name. 7.1.2-35 matched `*` against a NULL name. Upstream's policy-open.xml holds only the nameless `<policy domain="Undefined" rights="none"/>`, and policy-tab.xml's coder rule for `{MPC,CACHE}` had no name either, so the head's tab listing dropped that rule as well. build.sh now names the open entry `open` (and fails if upstream's line is gone), and policy-tab.xml names the rule `mpc`. Neither name changes enforcement: coder and path checks match on domain and pattern, and nothing looks these names up. The new rows require the MPC rule in the tab listing and the open policy's path and entry from `magick-open -list policy`.

Checked locally: both patches apply in order to the 7.1.2-36 tarball (sha256 5ba807e3…, the recipe's), and constitute.c and policy.c compile cleanly with `-Wall -Wextra` in a native configure. No local package build was made (the disk was under the floor). CI builds and certifies the three packages.

## 7.1.2-36-2: montage, composite and compare keep their output after a failed input (homescoop#2219; 2026-11-24)

The negative is this PR's first head, 53550132: the new `multi-input-write.mjs` and the 7.1.2-36-2 version bump, with 7.1.2-36-1's write-temp-then-rename.patch (ladder-build run 45308971608, kernel 1.110.1, users enforce). Its build is the published 7.1.2-36-1's: the run's reviewer found the head's and npm's 7.1.2-36-1 binaries, archives and file modes identical, and reproduced the failure on npm's 7.1.2-36-1.

- **#2219, `multi-input-write.mjs`.** `magick montage -geometry +0+0 -tile 2x1 a.png missing.png b.png m.png`, the same with `.keep` first (`mk.png`), `magick composite -geometry +5+0 a.png missing.png b.png o.png` and `magick compare -metric AE a.png missing.png a2.png d.png` wrote nothing, and `identify` over those outputs then had nothing to list:

  ```text
  browser-cert: FAIL packages/imagemagick/cert/multi-input-write.mjs
  AssertionError [ERR_ASSERTION]: montage, composite and compare write their output after one failed input (homescoop#2219: the failed read left its error pending, and the write was then discarded)
  + actual - expected

    {
  +   'd.png': '',
  +   'm.png': '',
  +   'mk.png': '',
  +   'o.png': ''
  -   'd.png': 'PNG 10 10',
  -   'm.png': 'PNG 20 10 srgb(255,0,0) srgb(0,0,255)',
  -   'mk.png': 'PNG 20 10 srgb(255,0,0) srgb(0,0,255)',
  -   'o.png': 'PNG 10 10 srgb(0,0,255) srgb(255,0,0)'
    }
  ```

  The rows before it passed on the head: the control montage (no failed input) writes `ok.png`, and each of the four commands exits as expected (1, and 2 for compare) and names `missing.png` or `.keep`, so only the outputs were missing. In write-temp-then-rename.patch, WriteImages renamed the finished temporary file over the target only when `exception->severity` held no error. montage, composite and compare read every input into that one exception before they write, so the failed read's FileOpenError (or the `.keep` decode error) was still there, and the correct output was removed with the temporary file. The patch now gives a write that starts with an error already pending an exception of its own (the same shape as read-own-errors.patch for reads), keeps or drops the temporary file on that write's severity, and merges its messages into the caller's exception afterwards; a write with nothing pending runs as before. The spec's last rows check that a write that fails by itself is still undone after a failed input: a montage to an 18000x10 `pano.webp` and to a new `new.webp`, and a composite onto a 17000x10 base, each fail with `width or height exceeds limit`, `pano.webp` stays byte-identical, `new.webp` isn't created and `ls -A` shows no temporary file. The existing temporary-file and failed-write rows (atomic-write.mjs, mogrify.mjs and mogrify-users.mjs) are unchanged.

Checked locally: the regenerated write-temp-then-rename.patch (`diff -u` against the 7.1.2-36 tarball, sha256 5ba807e3…, the recipe's) applies after the other patches in their order, with offsets and no fuzz, and constitute.c compiles cleanly with `-Wall -Wextra` in a native configure. A native build of that tree without delegates, with PPM files, shows the same difference as the cert: with 7.1.2-36-1's patch montage, composite and compare after `missing.ppm` write nothing; with the new one they write all three. No local package build was made (the disk was under the floor). CI builds and certifies the three packages.

## 7.1.2-36-3: shim drift, posix_spawn marks dup'd stdio slots (homescoop#2369; 2026-12-04)

7.1.2-36-3 links the updated `shims/slicc/slicc_spawn.c`. After the `[target, source]` pairs for fds above 2, `posix_spawn` now sends one pair `[n, source]` for each stdio slot whose last file action is a dup2, so the kernel can tell `adddup2(n, n)` from an untouched close-on-exec fd (slicc-kernel#2460 reads it). The stdio array is unchanged, and older kernels skip the pairs. On #2371, npm-parity found that the build differs from the published 7.1.2-36-2 in `bin/magick.wasm`, so this is a packaging bump. The package's own code is unchanged. The behaviour tests are `shims/slicc/test/spawn.test.mjs`'s close-on-exec cases, which fail with the old shim.

## 7.1.2-38-1: upstream ImageMagick 7.1.2-38 (homescoop#2513; 2026-12-15)

Against the published 7.1.2-36-3, `checklist.mjs` fails at its first assertion, as at every upstream bump: `magick -version` reports `Version: ImageMagick 7.1.2-36`, and the spec requires recipe.yaml's `7.1.2-38`.

All eight patches are regenerated against the 7.1.2-38 tarball (sha256 87b7fa4c…, the recipe's), each against the tree the patches before it leave, so that in their order every hunk applies at its own line with no offset and no fuzz (GNU patch 2.8.1, `-F0`). Three needed more than new line numbers, all for 7.1.2-37's changes. In mogrify-inplace-keep-mode-owner.patch, the last hunk replaces the target in the same place, MogrifyImageCommand's write of the temporary file, after upstream's new code: since 7.1.2-37 upstream chmods the temporary file to the target's mode & 0777, dates it when `-define preserve-timestamp=true` is given, and removes it when the rename fails. In mogrify-per-file-status.patch, the context of the last hunk names `option` where 7.1.2-36 had `argv[i]`. In path-policy-keep-errno.patch, errno is still restored right after the realpath call, which is now followed by upstream's `resolved_path` fallback. 7.1.2-38's own changes there (a write-policy check on the real target before mogrify's temporary file, and a length check on its name) sit before the patched lines and leave them as they were.

- **`-define preserve-timestamp=true`, `mogrify.mjs`.** Upstream 7.1.2-37 dates the temporary file and then renames it, so in-place mogrify keeps the file's time; 7.1.2-36 dated the old file just before replacing it, and the time was lost. The patch's copy path (a symlink, a file with more than one link, another user's file, or a temporary file in `$TMPDIR`) writes the image into the target, which dates it now, so the patch now dates the target again after that copy. With t.png and real.png dated @1000000000 and l.png a symlink to real.png, 7.1.2-36-3's patch set gives:

  ```text
  $ magick mogrify -define preserve-timestamp=true -resize 50% t.ppm l.ppm; stat -f "%m %HT" t.ppm real.ppm
  1797331290 Regular File
  1797331290 Regular File
  ```

  7.1.2-38 with this PR's patches keeps `1000000000` for both, and without the new line in the patch real.ppm (the copy path) is again dated now (`1797334393`).

- **`mogrify -path out -- p.png`, `mogrify.mjs`.** 7.1.2-36 built the `-path` output name from the current argument, which after `--` is `--` itself, so the image went to `out/--` and `out/p.png` didn't exist:

  ```text
  $ magick mogrify -path out -resize 50% -- p.ppm; ls -A out
  --
  ```

  Since 7.1.2-37 upstream takes the name from the file. With 7.1.2-38, `out` holds `p.ppm` (20x10), and `p.ppm` stays 40x20.

- **`magick composite`'s image order, `composite.mjs` and `multi-input-write.mjs`.** Since 7.1.2-37 (upstream commit 021dbe4f4e, unchanged in 7.1.2-38), CompositeImageCommand takes the first image as the base and the second as the overlay, the reverse of 7.1.2-36 and of upstream's documented `composite overlay base output`. `composite.mjs` checks the order this package ships: `magick composite -geometry +5+5 logo.png photo.png cmd.png`, with a 2x2 red logo and a 100x80 blue photo, gives a 2x2 red image; `magick photo.png logo.png -geometry +5+5 -composite` puts the logo on the photo (100x80, red at 5,5 and 6,6, blue at 0,0 and 7,7) in both versions. 7.1.2-36-3 fails the first row:

  ```text
  $ magick composite -geometry +5+5 logo.ppm photo.ppm cmd.ppm; magick identify -format '%w %h %[pixel:p{0,0}] %[pixel:p{1,1}]' cmd.ppm
  100 80 srgb(0,0,255) srgb(0,0,255)
  ```

  In `multi-input-write.mjs`, `magick composite -geometry +5+0 a.png missing.png b.png o.png` now gives red at 0,0 and blue at 7,5 (7.1.2-36-3: blue, then red), and the row whose own WebP write must fail after a missing input names the 17000x10 `wide.png` first, so that it is the base in this order. The rows still check what #2219 is about: the output is written after a failed input, and a write that fails by itself leaves the target.

Checked locally with native builds (no delegates, PPM files) of the 7.1.2-36 tarball with origin/main's patches (7.1.2-36-3's patch set) and of the 7.1.2-38 tarball with this PR's patches; mogrify.c, constitute.c and policy.c compile without warnings under `-Wall -Wextra`. The cert's own run of these rows is CI's: the kernel isn't run locally. The other rows of the specs are unchanged.

## 7.1.2-38-2: etc/ modes, the #1209 coverage rows (homescoop#2515, #1209, #1741; 2026-12-21)

The release changes one build step: build.sh sets every file under `etc/` to 0644. Everything else is cert coverage. The rows' commands were run in slicc-kernel 1.110.1 under users enforce against the published tarballs named below. A native build of the unpatched upstream 7.1.2-38 tarball (sha256 87b7fa4c…, the recipe's; no delegates, PPM files) tells upstream's behaviour from this package's. CI's cert run of this PR is the positive run of the committed specs.

- **#2515, `cert/lib/wasm-check.mjs`.** Against the published 7.1.2-38-1 (and wasm-imagemagick-heif 7.1.2-38-1, the same eight files):

  ```text
  Error: ai-ecoverse-wasm-imagemagick-7.1.2-38-1.tgz: files under package/etc are not 0644 (homescoop#2515):
    package/etc/ImageMagick-7-open/policy-limited.xml -rwxr-xr-x
    package/etc/ImageMagick-7/policy-limited.xml -rwxr-xr-x
    package/etc/ImageMagick-7-open/policy-open.xml -rwxr-xr-x
    package/etc/ImageMagick-7/policy-open.xml -rwxr-xr-x
    package/etc/ImageMagick-7-open/policy-secure.xml -rwxr-xr-x
    package/etc/ImageMagick-7/policy-secure.xml -rwxr-xr-x
    package/etc/ImageMagick-7-open/policy-websafe.xml -rwxr-xr-x
    package/etc/ImageMagick-7/policy-websafe.xml -rwxr-xr-x
  ```

  The published 7.1.2-36-3 passes (`42 files under etc/, all 0644`), and so does 7.1.2-38-1 with `chmod 0644` on those files. The 0755 comes from upstream: the 7.1.2-38 source tarball has `config/policy-*.xml` at 0775, and build.sh copied them with their mode. `scripts/test/imagemagick.test.mjs` checks wasm-check.mjs on a stub tarball with one 0755 file under etc/.

- **`mogrify.mjs`, mogrify-per-file-status.patch with a corrupt file and with `-path`/`-format`.** The published 7.1.2-34-9.6 (before the patch, as upstream) fails each row: with `bad.png` a PNG cut at 100 bytes, `mogrify -resize 50% a.png bad.png b.png` leaves the file after it at 40x20; `mogrify -path out -resize 50% bad.png b.png c.png` and `mogrify -path out2 -resize 50% nope.png c.png` write nothing to out or out2 (`identify: unable to open image 'out/b.png': No such file or directory`); `mogrify -format jpg -resize 50% bad.png b.png c.png` writes no `.jpg`. 7.1.2-38-1 resizes them, writes out/b.png and out/c.png (20x10) and the JPEGs, exits 1 and reports one error for the corrupt file (`unexpected end-of-file 'bad.png' @ error/png.c`) besides libpng's warning.

- **`mogrify-users.mjs`, HomescoopFallbackTemp's skips.** As kim over root's 0666 w.png in root's 0755 /tmp/rd, the published 7.1.2-34-9.6 refuses all of the new good writes, rc 1, w.png unchanged:

  ```text
  mogrify: unable to create temporary file `/tmp/rd/w.png': Not a directory @ error/mogrify.c/MogrifyImageCommand/3971.
  mogrify: unable to create temporary file `/tmp/rd/w.png': Permission denied @ error/mogrify.c/MogrifyImageCommand/3971.
  magick: unable to create temporary file '/tmp/rd/w.png': Permission denied @ error/constitute.c/WriteImages/1986.
  mogrify: unable to create temporary file `/tmp/rd/w.png': Filename too long @ error/mogrify.c/MogrifyImageCommand/3971.
  magick: unable to create temporary file '/tmp/rd/w.png': Filename too long @ error/constitute.c/WriteImages/1986.
  ```

  (`TMPDIR=~/afile`, `MAGICK_TEMPORARY_PATH= TMPDIR=/tmp/rd`, `MAGICK_TEMPORARY_PATH=/tmp/rd TMPDIR=/tmp/rd`, a 4200-character `TMPDIR` and `MAGICK_TEMPORARY_PATH`.) 7.1.2-38-1 writes all of them through /tmp, and with /tmp made 0755 its refusals read `tried /home/kim/afile (Not a directory), /tmp (Permission denied)` and `tried /tmp/rd (Permission denied), /tmp (Permission denied)`, the empty directory skipped and the repeated one tried once. The group rows now print `stat` before the write too; 7.1.2-34-9.1 fails them (`kim kim 640` after kim's write, `root root 640` after root's), as wasm-imagemagick-heif's NEGATIVE.md records for #1383.

- **`links.mjs`.** The dangling-link row pins upstream's behaviour since 7.1.2-36: `magick -size 10x10 xc:red d.png` with `d.png -> nowhere.png` exits 1 with `attempt to perform an operation not authorized by the security policy 'd.png' @ error/blob.c/OpenBlob/3483`, and so does `mogrify`; nowhere.png isn't created. The native unpatched 7.1.2-38 refuses the same write (`d.ppm`), and the published 7.1.2-36-3 refuses it too; the published 7.1.2-34-9.6 (upstream 7.1.2-34) exits 0 and creates nowhere.png, so the row tells the two apart. The other rows (magick through a link into another directory, mogrify and magick through a link to a two-frame GIF) pass on 7.1.2-34-9.6 and 7.1.2-38-1: parity rows. 7.1.2-34-9.4 replaced a link with a 0600 file (the 9.5 section above). The row through a link into a directory the user can't write is new and runs only on this PR's build. The hard-link copy path (`st_nlink > 1`) has no row: slicc-kernel's `ln` makes no hard links.

- **`atomic-write.mjs`, no encoder, MPC and `tile:mpr:`.** Parity rows: the published 7.1.2-34-9.1, 7.1.2-34-9.6, 7.1.2-36-3 and 7.1.2-38-1 all give the same results. `magick p.png q.xcf` and the same over an existing file write PNG bytes under the name, rc 0, with `no encode delegate for this image format 'XCF' @ warning/constitute.c/WriteImage`; `magick p.png dng:m2.dng` leaves m2.dng and writes a file literally named `dng:m2.dng`. `mogrify -format dng p.png` (and xcf) over an existing p.dng leaves p.dng at 0 bytes and the image in `dng:p.dng-30ce5032~`, rc 0. The native unpatched 7.1.2-38 does exactly the same:

  ```text
  $ printf old > p.dng; magick mogrify -format dng p.ppm; echo rc=$?; wc -c < p.dng; ls -A
  mogrify: no encode delegate for this image format `DNG' @ warning/constitute.c/WriteImage/1520.
  rc=0
         0
  dng:p.dng-9cdd5b24~
  p.dng
  p.ppm
  ```

  Upstream's MogrifyImageCommand creates the empty backup `p.dng-xxxxxxxx~`, writes to `dng:p.dng-xxxxxxxx~`, WriteImage's no-encoder fallback writes the PNG to that literal name, the status stays true, and the empty backup is renamed over p.dng. This package ships it as upstream has it (README, Writing HEIC / AVIF), and the row asserts it, so an upstream fix fails the row on a later bump. MPC through magick-open writes o.mpc and o.cache directly (no temporary file), and the tab policy's refusal leaves both byte-identical. `tile:mpr:tile` leaves a cwd file named tile alone, and `-write mpr:reg` creates no file reg.

- **`fonts.mjs`.** 7.1.2-34-9.1 has no default font (the 9.2 section above: `label:hi` without `-font` is `unable to read font`), so its first row, the four type.xml faces in `magick -list font`, can't hold there. On 7.1.2-38-1 the four faces draw Hamburgefonts 272, 294, 272 and 295 px wide (label:, pointsize 40): Oblique shares Regular's advance widths, so the row asserts different pixels for every pair and a wider bold face, not four different widths. `-font Arial` exits 0 with `unable to read font 'Arial' @ warning/annotate.c/RenderType/1119` and draws the Helvetica image.

- **`delegates.mjs`.** 7.1.2-32-3 links no libwebp (the first section above), so magick hands the lossless WebP write to a cwebp delegate slicc doesn't have (`cwebp: command not found`, `delegate failed`, rc 1), as the cert job's negatives run showed. On 7.1.2-36-3 and 7.1.2-38-1 every lossless round trip gives `0 (0)`, the lossy JP2 (`-quality 50`) `9.24575`, JPEG at quality 100 4:4:4 a PSNR of 50.5 dB, and the two spec-written ICC profiles convert the plasma (AE 38.5) and back with 1.5 pixels still differing; on this PR's first CI run the worst of them was 8 levels off (PAE 2056), so the row bounds the mean absolute error (under 0.001) and the peak at 16 levels (PAE <= 4096), which leaves room above the measured 2056 and still catches a defect confined to a few pixels. The lossy JP2 row is the row's own negative: compare finds a difference when there is one.

These rows ran as commands in the kernel, not as the committed spec files, against the older tarballs; local browser runs stopped on 2026-12-21 (host load). The committed specs' negatives are `cert/meta.json` `negatives` (homescoop#2705), which the cert job runs against the published versions: 7.1.2-34-9.6 for `mogrify.mjs` (the corrupt-file row), `mogrify-users.mjs` (the fallback row) and `links.mjs` (the dangling-link row), 7.1.2-34-9.1 for `fonts.mjs`, and 7.1.2-32-3 for `delegates.mjs`, each with the failure it must show. So that each new row is the first to fail on its version, the corrupt-file block runs first in `mogrify.mjs`, and in `mogrify-users.mjs` the group rows run first and the fallback row before the #1656 row; the rows themselves are unchanged, and the fallback row's sizes follow from w.png's size at its new place.

## 7.1.2-38-3: OpenJPEG with the fixes no release has (2026-12-23)

`delegates.mjs` already reads and writes JPEG 2000, lossless and lossy. Its new last row reads which wasm-openjpeg `THIRD-PARTY-NOTICES.md` names. The published 7.1.2-38-2 links 2.5.4-1 and fails that row, and only it; the cert job runs it (`negatives` in `meta.json`). wasm-imagemagick-relink's `relink-check.mjs` compares the linked archive itself with the published wasm-openjpeg 2.5.4-3. The problems themselves are not triggered.

## 7.1.2-38-4: FreeType 2.15.0, libjpeg-turbo 3.2.1, Little CMS 2.20, libiconv 1.19.1; a current Emscripten and libc (2026-12-24)

The `cert` job runs `cert/libraries.mjs` on the published 7.1.2-38-3, which fails with `links FreeType 2.15.0 or later: 2.13.3`. FreeType 2.15.0 fixes CVE-2026-95512 and libjpeg-turbo 3.2.1 CVE-2026-75466. The problems themselves are not triggered.

ImageMagick is built with Emscripten 6.0.9 and its libc, through `scripts/emscripten-6-env.sh`. `configure` gets `--build` now. Without it, it ran its test programs, which can't write a file on the host with this toolchain, so every `AC_CHECK_SIZEOF` came out empty and the build stopped at `unknown type name 'MagickFloatType'`. `config.h` is the same as with 4.0.23.
