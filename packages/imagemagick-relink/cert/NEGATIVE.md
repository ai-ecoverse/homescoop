# Negative: wasm-imagemagick-relink

New package (homescoop#593). Before 7.1.2-34-5 the kits shipped inside the
runtime packages, in share/. These are the failures of what was there before.

## A kit whose relink.sh still links with -g

The first local build of this package (2026-10-16, macOS, Emscripten
4.0.23) still used the -34-4 `relink.sh` (`em++ -g -O2`), while the build
linked with `-g2`. relink-check.mjs caught it at the size check: DWARF came
back.

```
Error: imagemagick: relinked magick.wasm is 16459977 bytes, the kit's build 7591652
```

## kit.json, override and docs cases

- `kit.json` is new. A runtime tarball of 7.1.2-34-4 has `share/imagemagick/relink`
  but no `kit.json`, so relink-check has nothing to compare against and fails
  reading it.
- The override case is #594's: on the 7.1.2-34-3 heif kit it fails with
  `relink.sh did not take libiconv.a from .../override` (packages/imagemagick-heif/cert/NEGATIVE.md).
- The docs case is #564's: on 7.1.2-34-2's first build it fails with
  `THIRD-PARTY-NOTICES.md cites README.md, Relinking, which has no such section`
  (packages/imagemagick/cert/NEGATIVE.md).

## 7.1.2-34-6: a mismatched pair (homescoop#678)

relink-check.mjs against the local 7.1.2-34-6 build of this package
(2026-10-16). With the same run's runtime artifacts (peers) it passes: both
`bin/magick.wasm` are the binaries kit.json names (`15bad72a…`, `16204822…`).
Each pair below fails:

- **Same version, other bytes.** A runtime artifact whose `bin/magick.wasm`
  has one extra custom section:

  ```
  Error: @ai-ecoverse/wasm-imagemagick@7.1.2-34-6 bin/magick.wasm from this run's host-imagemagick-pr0 (e9420b43…) is 3e4beb31827351ef216ef85edbe98248e80bbfe96c15d55fa5ab9d9c3aed8a5c, but share/imagemagick/relink/kit.json names 15bad72a983dd5df66801b7e75aa4802411b6a408bc3015ff28d7e84d5d16707: the kit is not that binary's build (homescoop#678)
  ```

- **Other version.** The published runtime 7.1.2-34-5 against the -34-6 kits:

  ```
  Error: …/ai-ecoverse-wasm-imagemagick-7.1.2-34-5.tgz is @ai-ecoverse/wasm-imagemagick@7.1.2-34-5, share/imagemagick/relink/kit.json @ai-ecoverse/wasm-imagemagick@7.1.2-34-6
  ```

- **No runtime of that version.** Not built in the run, and not on the registry:

  ```
  Error: @ai-ecoverse/wasm-imagemagick@7.1.2-34-6 is neither built in this run (no …/host-imagemagick-prN) nor on the registry: share/imagemagick/relink would ship without its runtime (homescoop#678)
  ```

Before -34-6, ladder-pr ran relink-check without `--runtime`, so none of these
pairs failed anything. The published 7.1.2-34-5 runtime also fails
wasm-check.mjs: `package.json homescoop.relink is (none), not @ai-ecoverse/wasm-imagemagick-relink`.

## 7.1.2-34-7: attested delegate libraries (homescoop#864; 2026-10-17)

7.1.2-34-7 changes only the build inputs. They're now zlib 1.3.1-4, libjpeg-turbo 3.1.2-4, libpng 1.6.59-3, lcms2 2.19.1-3, libtiff 4.7.2-3, libwebp 1.6.0-3, openjpeg 2.5.3-1, freetype 2.13.3-3, libxml2 2.15.4-2, libiconv 1.19.0-2 and (heif, relink) libheif 1.23.6-4. Each is the attested latest. libwebp moves from upstream 1.5.0 to 1.6.0 and libiconv from 1.18 to 1.19, and the notices follow them.

The ImageMagick code is unchanged, so the negatives above still stand. The first ladder-pr run of homescoop#929 is a negative for its inputs too. With libwebp 1.6.0-2, whose `libwebp.pc` lacks libsharpyuv, the magick link failed with `undefined symbol: SharpYuvInit / SharpYuvGetConversionMatrix / SharpYuvConvert`. libwebp 1.6.0-3 (homescoop#930) fixes that, and the second run is green.

## 7.1.2-34-8: configure.xml without build paths (homescoop#937; 2026-10-17)

The runtime packages' `configure.xml` no longer holds build paths. The kit's version follows them, because the three packages are one version. The kit itself is unchanged. Its delegate archives, copied from the attested packages, still carry their own build paths in debug info. That belongs to those packages, not this release.

## 7.1.2-34-9: no DWARF, no build paths (homescoop#908; 2026-10-17)

`node scripts/check-no-debug.mjs imagemagick-relink` (host-run's #908 check) fails on the published 7.1.2-34-8: 20 file(s) ship 19,309,880 bytes of DWARF.

The published 7.1.2-34-8 also has 652 occurrence(s) of the CI build directory `/tmp/homescoop-work` in share/imagemagick/relink/liblcms2.a, share/imagemagick/relink/libxml2.a, share/imagemagick/relink/libfreetype.a (`__FILE__` strings and DWARF), so the bytes depend on where it was built.

7.1.2-34-9 is built with `-ffile-prefix-map` (the checkout as `/src`, WORK as `/build`, PREFIX as `/prefix`), and host-run strips every wasm module, archive and object with `llvm-objcopy --strip-debug`. The name section stays, and check-no-debug asserts that no other section is lost. The package code is unchanged, so its specs pass on 7.1.2-34-8 too; the negative is the #908 check.

## 7.1.2-34-9.1: the #562 and #624 patches in the kits (2026-10-18)

The kits ship wasm-imagemagick(-heif) 7.1.2-34-9.1's objects, built with write-temp-then-rename.patch and mogrify-format-over-existing.patch. The published -9 kits relink programs that clobber an existing target on a failed write, and that write PNG bytes for `mogrify -format webp` over an existing .webp. See packages/imagemagick/cert/NEGATIVE.md. relink-check.mjs relinks both kits.

## 7.1.2-34-9.2: the burn-down patches in the kits (2026-10-20)

The kits ship wasm-imagemagick(-heif) 7.1.2-34-9.2's objects: the timer fix (#679), JP2 tiling above 16 MP (#561), and the owner check in the atomic write (#1258). The default font and the MPC policy are runtime files (etc/), not in the kits. See packages/imagemagick/cert/NEGATIVE.md.

## 7.1.2-34-9.3: the delegate pins (2026-10-20)

A pin-only release, with no ImageMagick change. The delegates move to their npm `latest` builds: libpng 1.6.59-4, libwebp 1.6.0-4, libtiff 4.7.2-4, libxml2 2.15.4-3, lcms2 2.19.1-4, freetype 2.13.3-4 and libiconv 1.19.0-3, plus libheif 1.23.6-7 for the heif build and the kits. Those builds fixed #941 (build paths), #925 (libwebp.pc lacked `Requires: libsharpyuv`) and #970 (libheif's plugin directory named the build dir). Their own NEGATIVE.md entries hold the before and after. Here, every spec passes as on 9.2, and `magick.wasm` names no build path.

## 7.1.2-34-9.4: version kept with imagemagick (homescoop#1491; 2026-10-20)

imagemagick and imagemagick-heif go to 7.1.2-34-9.4 for the shim drift on #1491, and imagemagick-relink's build.sh requires the same version (`bump them together`), so it moves with them. Its relink kit picks up the same updated `shims/slicc`. The package's own code is unchanged.

## 7.1.2-34-9.5: the kits follow wasm-imagemagick(-heif) 9.5 (homescoop#1381; 2026-10-21)

The kits ship 9.5's objects: mogrify.o carries mogrify-inplace-keep-mode-owner.patch and constitute.o the metadata copy in write-temp-then-rename.patch, and the heif kit takes wasm-libheif 1.23.6-8's archives. relink-check.mjs checks that each kit's kit.json names this version's `bin/magick.wasm`, so a 9.4 kit can't pass for 9.5. The behaviour negatives are wasm-imagemagick's (NEGATIVE.md there).

## 7.1.2-34-9.6: the kits follow wasm-imagemagick(-heif) 9.6 (homescoop#1608; 2026-10-22)

The kits ship 9.6's objects: constitute.o carries write-temp-then-rename.patch's `HomescoopReplaceKind` and `HomescoopFallbackTemp`, and mogrify.o their use in mogrify-inplace-keep-mode-owner.patch. relink-check.mjs checks that each kit's kit.json names this version's `bin/magick.wasm`, so a 9.5 kit can't pass for 9.6. The behaviour negatives are wasm-imagemagick's (NEGATIVE.md there).

## 7.1.2-34-9.7: the kits follow wasm-imagemagick(-heif) 9.7 (homescoop#1655, #1656; 2026-10-22)

The kits ship 9.7's objects: constitute.o carries write-temp-then-rename.patch's `HomescoopFallbackTemp` that tries each temporary directory, and mogrify.o mogrify-per-file-status.patch. relink-check.mjs checks that each kit's kit.json names this version's `bin/magick.wasm`, so a 9.6 kit can't pass for 9.7. The behaviour negatives are wasm-imagemagick's (NEGATIVE.md there).

## OpenJPEG 2.5.4 (homescoop#1957)

7.1.2-34-9.7 ships libopenjp2.a from wasm-openjpeg@2.5.3-1 in both kits. The new archive equality assertion rejects those bytes against wasm-openjpeg@2.5.4-1 before relinking.

The recipe pin moves to wasm-openjpeg@2.5.4-1 and the package is rebuilt, so the static link includes the opj_jp2_read_header error check from OpenJPEG 2.5.4.

Checked locally by running the new relink-check.mjs against the published 7.1.2-34-9.7 tarball: it fails with `imagemagick: libopenjp2.a differs from wasm-openjpeg@2.5.4-1`, before invoking the linker.

## 7.1.2-36-1: the kits follow wasm-imagemagick(-heif) 7.1.2-36-1 (homescoop#2218, #2217; 2026-11-24)

The kits ship 7.1.2-36-1's objects. constitute.o carries read-own-errors.patch, which judges each read by its own errors so that identify goes on after a non-image, and policy.o carries path-policy-keep-errno.patch, so a refused open reports its own errno. relink-check.mjs checks that each kit's kit.json names this version's `bin/magick.wasm`, so a 7.1.2-35-1 kit can't pass for 7.1.2-36-1. The behaviour negatives are wasm-imagemagick's (see its NEGATIVE.md): on the head before the fix, identify over `*` listed nothing after `.keep`, a refused write reported `Invalid argument`, and `-list policy` under the open policy printed nothing.

## 7.1.2-36-2: the kits follow wasm-imagemagick(-heif) 7.1.2-36-2 (homescoop#2219; 2026-11-24)

The kits ship 7.1.2-36-2's objects. constitute.o carries write-temp-then-rename.patch with the rename judged on the write's own errors, so montage, composite and compare keep their output after a failed input. relink-check.mjs checks that each kit's kit.json names this version's `bin/magick.wasm`, so a 7.1.2-36-1 kit can't pass for 7.1.2-36-2. The behaviour negative is wasm-imagemagick's (see its NEGATIVE.md): on this PR's first head (53550132, run 45308971608, 7.1.2-36-1's patch), `multi-input-write.mjs` found none of m.png, mk.png, o.png and d.png written.

## 7.1.2-36-3: the kits follow wasm-imagemagick(-heif) 7.1.2-36-3 (homescoop#2369, #2371; 2026-12-04)

The kits ship 7.1.2-36-3's objects. wasm-imagemagick and wasm-imagemagick-heif 7.1.2-36-3 link the updated `shims/slicc/slicc_spawn.c` (posix_spawn sends a pair for each stdio slot whose last file action is a dup2), and ImageMagick's own code is unchanged. build.sh refuses a kit whose version differs from the runtime packages', so the kits move with them. relink-check.mjs checks that each kit's kit.json names this version's `bin/magick.wasm`, so a 7.1.2-36-2 kit can't pass for 7.1.2-36-3. The behaviour tests are `shims/slicc/test/spawn.test.mjs`'s close-on-exec cases, which fail with the old shim.

## 7.1.2-38-1: the kits follow wasm-imagemagick(-heif) 7.1.2-38-1 (homescoop#2513; 2026-12-15)

The kits ship upstream 7.1.2-38's objects, built with the regenerated patches. libMagickWand-7.Q16HDRI.a's mogrify.c carries mogrify-inplace-keep-mode-owner.patch, which now also dates the target after its copy path when `-define preserve-timestamp=true` is given. relink-check.mjs checks that each kit's kit.json names this version's `bin/magick.wasm`, so a 7.1.2-36-3 kit can't pass for 7.1.2-38-1. The behaviour negatives are wasm-imagemagick's (see its NEGATIVE.md): 7.1.2-36-3 dates an in-place mogrify's output at the time of the write despite `-define preserve-timestamp=true`, writes `mogrify -path out -- p.png` to `out/--`, and composites in 7.1.2-36's image order.

## 7.1.2-38-2: the kits follow wasm-imagemagick(-heif) 7.1.2-38-2; the reviewers' peer path (homescoop#2515, #1741; 2026-12-21)

The kits ship 7.1.2-38-2's objects, which are 7.1.2-38-1's: the runtime release changes only the modes of files under `etc/`, which no kit holds. relink-check.mjs checks that each kit's kit.json names this version's `bin/magick.wasm`, so a 7.1.2-38-1 kit can't pass for 7.1.2-38-2.

relink-check.mjs looked for this run's runtime tarballs only in `$HOMESCOOP_CERT_PEERS` or `.homescoop-out/peers`. The reviewers' artifacts are in `$RUNNER_TEMP/review/artifacts`, so a reviewer who ran it without setting `HOMESCOOP_CERT_PEERS=$RUNNER_TEMP/review/artifacts` (the old checklist named `$RUNNER_TEMP/artifacts`, which no longer exists) got the registry's runtime of that version, which for an unpublished release fails with `is neither built in this run ... nor on the registry`. It now takes the runtime from `scripts/peer-tarball.mjs`, which searches `$HOMESCOOP_CERT_PEERS`, `.homescoop-out/peers` and `$RUNNER_TEMP/review/artifacts` in that order and checks each artifact's `package.tgz.sha256` and version. `scripts/test/imagemagick.test.mjs` fails on the old relink-check.mjs (it reads `HOMESCOOP_CERT_PEERS` itself), and `scripts/test/peer-tarball.test.mjs` covers the search order.

## 7.1.2-38-3: the kits carry wasm-openjpeg 2.5.4-3 (2026-12-23)

relink-check.mjs compares each kit's `libopenjp2.a` with the one in the wasm-openjpeg that recipe.yaml pins. It named 2.5.4-1 itself until now. The published 7.1.2-38-2 kits carry 2.5.4-1's archive, so the check fails on them with `imagemagick: libopenjp2.a differs from @ai-ecoverse/wasm-openjpeg@2.5.4-3`.

## 7.1.2-38-4: the kits need Emscripten 6.0.9 (2026-12-24)

`relink-check.mjs` relinks both kits with plain Emscripten 6.0.9 from the emsdk, as the README says, and not with homescoop's patched tree. Without `--allow-multiple-definition` in `relink.sh` that stops with `duplicate symbol`, because Emscripten's own `libstubs.a` defines the user lookups too. Without `--stack-first`, `scripts/stack-first.mjs` refuses the relinked `magick.wasm`.
