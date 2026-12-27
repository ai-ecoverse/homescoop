# `@ai-ecoverse/wasm-imagemagick`

[ImageMagick](https://imagemagick.org/) 7.1.2-39 `magick` CLI for
[slicc](https://github.com/ai-ecoverse/slicc)'s wasm realm. `convert`,
`identify`, and `mogrify` are argv0 aliases of the same binary.

For HEIC/HEIF/AVIF, use `@ai-ecoverse/wasm-imagemagick-heif` instead (optional:
it contains an HEVC decoder). Both have the same commands, so install one of the two.

Delegates: zlib, jpeg, png, tiff, webp, openjpeg, lcms2, freetype, libxml2.

Since 7.1.2-32-4 all of them are linked; 7.1.2-32-3 and older built without
webp, freetype and libxml2 (no WebP, no `-annotate`/TTF, no MSL or internal
SVG renderer), though this list named them. There is no fontconfig. Since
7.1.2-34-9.2 the package has a default font, URW Nimbus Sans (Helvetica,
regular, bold, oblique and bold oblique, from gsfonts in `etc/fonts`), so
`label:`, `caption:` and `-annotate` work without `-font`. Other fonts need
`-font path/to/font.ttf` (or a Type 1 `.pfb`).
Configure XMLs ship under `etc/ImageMagick-7/`; the slicc manifest sets
`MAGICK_CONFIGURE_PATH` so `colors.xml` / `policy.xml` resolve.
SVG goes through the internal MSVG renderer: `delegates.xml` has no
inkscape or rsvg-convert entries, as neither program exists in slicc.

WebP lossless (`-define webp:lossless=true`) drops the RGB of fully transparent
pixels, as libwebp does by default; add `-define webp:exact=true` to keep it.

WebP holds at most 16383 px a side. A wider image is refused (`width or
height exceeds limit`, rc 1) before the output is opened, so an existing
`.webp`, the input of an in-place `magick a.webp -resize 200% a.webp`
included, is left as it was (homescoop#585; until 7.1.2-34-2 it was
truncated). Resize to at most 16383 px, or write another format.

A write over an existing file (`magick … out.png`, `mogrify`) is encoded to a
temporary file and replaces the target only once the image is complete, so a
failed encode leaves the file as it was. The temporary file goes beside the
target; when that directory isn't writable (a file you may write in a
directory you may not), it goes in the first of `$MAGICK_TEMPORARY_PATH`,
`$TMPDIR` and `/tmp` that takes it, and the finished image is copied into
the file (homescoop#1656; 7.1.2-34-9.6 tried only the first of them that was
set). When no temporary file can be created anywhere, the write is refused
with the directories it tried (`unable to create temporary file 'f.png':
tried /nonexistent (No such file or directory), /tmp (Permission denied)`,
rc 1) and the file is left as it was (homescoop#1608; until 7.1.2-34-9.5 it
was written in place, and a failed encode truncated it).
A write through a symlink whose target doesn't exist yet is refused (`not
authorized by the security policy`, rc 1), as upstream does since 7.1.2-36.

`mogrify` over several files goes on with the rest when one fails (missing,
undecodable, a failed encode, or a refused write), reports each failure and
exits 1; the failed file is left as it was (homescoop#1655).

Since 7.1.2-39 an SVG or MVG file that names another image file (`<image
xlink:href="logo.png"/>`) no longer loads it: `magick page.svg out.png` says
`NotAuthorized` with the file's name, exits 1 and writes nothing. For files
you trust, allow it:

```bash
magick -define svg:external-references=true page.svg out.png
```

Images inside the SVG (`data:`) and `-draw "image …"` work as before.

`identify` over several files (`identify '*'`, a list, or `img%d.png[1-5]`)
goes on after one that isn't an image or can't be read, reports it and
exits 1 (homescoop#2218; upstream 7.1.2-39 drops every image after the
first failure, and this package patches that). A refused open reports the
real reason, such as `Permission denied` (homescoop#2217).

`magick montage`, `magick composite` and `magick compare` write their output
when one of their inputs is missing or isn't an image, report that input and
exit 1 (`compare` 2) (homescoop#2219; until 7.1.2-36-1 the finished output was
discarded, because the failed read's error was still pending when the write
decided whether to keep its temporary file). A write that fails by itself
still leaves the target as it was and no temporary file behind.

Since 7.1.2-37, upstream's `magick composite` (and `composite`) takes the
first image as the base and the second as the overlay, the reverse of its
documented `composite overlay base output`: `magick composite logo.png
photo.png out.png` gives a logo-sized image. `magick photo.png logo.png
-composite out.png` puts the logo on the photo, as before.

```bash
pnpm add -g @ai-ecoverse/wasm-imagemagick
magick -version
convert logo: out.png
```

## Switching

`@ai-ecoverse/wasm-imagemagick` and `@ai-ecoverse/wasm-imagemagick-heif` are
drop-in alternatives with the same commands (`magick`, `convert`,
`identify`, `mogrify`, `magick-open`). Install one of them. To switch,
remove the other first:

```bash
pnpm remove -g @ai-ecoverse/wasm-imagemagick-heif
pnpm add -g @ai-ecoverse/wasm-imagemagick
magick -version   # "Delegates (built-in):" lists heic only for wasm-imagemagick-heif
```

With both installed, one package provides the shared commands and the other
is ignored without a warning. wasm-imagemagick-heif declares
`"slicc": { "replaces": ["@ai-ecoverse/wasm-imagemagick"] }`: with
slicc-kernel 1.94.0 or later it wins automatically when both are installed
together (e.g. both global). On older kernels this package wins, so remove
it first.

## Resource limits

The default `etc/ImageMagick-7/policy.xml` is sized for a browser tab, where
the wasm heap tops out at 2 GiB and a runaway allocation can freeze the tab:

| Resource | Limit | Why |
| --- | --- | --- |
| width, height | 64000 px | only absurd sizes; area bounds what an image costs, so an 18000x3000 panorama works |
| area | 64 MP | a 48 MP phone photo (8064x6048) or a 54 MP panorama (18000x3000) fits; a 30000x30000 request fails at once instead of allocating |
| memory | 1536 MiB | a 48 MP RGB image in Q16HDRI is about 580 MiB; resizing holds the source and the result |
| map | 256 MiB | in wasm the memory-mapped cache is heap too: memory + map is 1.75 GiB, under the build's 2 GiB maximum |
| disk | 0 | no pixel cache on disk: in the browser that spills to storage and a 48 MP resize took minutes; anything over memory fails at once |

With disk at 0, MPC (which persists the pixel cache to a disk file) is
refused by policy: use `magick-open` for `.mpc`. JPEG 2000 above 16 MP is
encoded in 1024x1024 tiles, so a 48 MP image fits the heap.

Over a limit, magick exits 1 with `width or height exceeds limit` or
`cache resources exhausted`, also for `identify -format`, which decodes the
image (plain `identify` and `identify -ping` only read the header).
`-limit` can only lower these. Until 7.1.2-34-1 width and height were 16000
px, which refused panoramas wider than that (homescoop#445). To lift them,
use `magick-open` (the same binary with upstream's `policy-open.xml` from
`etc/ImageMagick-7-open`), or set `MAGICK_CONFIGURE_PATH` to that directory
(`magick -list policy` shows where the package is installed):

```bash
magick-open -size 70000x500 xc:white long.png   # wider than 64000 px
MAGICK_CONFIGURE_PATH=/path/to/package/etc/ImageMagick-7-open magick ...
```

The tab can still run out of memory without limits.

## Writing HEIC / AVIF

This package has no HEIC, HEIF or AVIF support at all; that is
`@ai-ecoverse/wasm-imagemagick-heif`, which reads them only. Upstream
ImageMagick doesn't fail when you write one anyway: `magick in.png out.heic` (or `.heif`, `.avif`) prints
`no encode delegate for this image format 'HEIC'` as a **warning**, writes the
input's own format (PNG here) under the `.heic` name and exits **0**
(homescoop#940). Only a built-in source such as `gradient:` fails with rc 1.
Check the result with `identify out.heic`, or write PNG, JPEG, WebP or TIFF.
`mogrify -format` to a format ImageMagick can only read (such as dng or
xcf) empties an existing file of that name and leaves the image in a file
named like `dng:f.dng-1a2b3c4d~` beside it, rc 0; upstream ImageMagick does
the same.

## Licences

`LICENSE` is ImageMagick's. `THIRD-PARTY-NOTICES.md` has the licences of the
libraries `bin/magick.wasm` links statically, among them GNU libiconv 1.19.1
(LGPL-2.1-or-later, through libxml2) and Emscripten's runtime.

The default font in `etc/fonts`, URW Nimbus Sans from gsfonts 8.11, is under
the GNU GPL with gsfonts' font exception: you can put these fonts in your own
non-GPLed documents. `etc/fonts/COPYING` is the GPL (version 2), and
`etc/fonts/README` is gsfonts' README, which states the exception. The
`license` field names it as `GPL-2.0-only WITH Font-exception-2.0`, the
nearest SPDX expression; the README's wording is the grant.

## Relinking (LGPL)

`bin/magick.wasm` links its libraries statically. The relink kit, which you
need to link `magick` again against your own GNU libiconv (LGPL-2.1-or-later,
through libxml2) or any other of its libraries, is a separate package on the
same registry:
[`@ai-ecoverse/wasm-imagemagick-relink`](https://github.com/ai-ecoverse/homescoop/tree/main/packages/imagemagick-relink),
at the same version as this package. Its `share/imagemagick/relink/` holds
magick's objects, every static library of the link, the link flags and
`relink.sh`.
With Emscripten 6.0.9:

```bash
npm pack @ai-ecoverse/wasm-imagemagick-relink@<this version> && tar xzf ai-ecoverse-wasm-imagemagick-relink-*.tgz
bash package/share/imagemagick/relink/relink.sh /tmp/relinked /path/to/dir/with/your/libs
cp /tmp/relinked/magick /tmp/relinked/magick.wasm node_modules/@ai-ecoverse/wasm-imagemagick/bin/
```

The kit lives outside this package so that the runtime download stays small
(homescoop#593; 7.1.2-34-2 to -34-4 shipped it in `share/`). The full source
build is
[`packages/imagemagick/build.sh`](https://github.com/ai-ecoverse/homescoop/tree/main/packages/imagemagick)
and its recipe.
