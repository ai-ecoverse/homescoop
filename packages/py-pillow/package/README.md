# `@ai-ecoverse/py-pillow`

Pillow 13.1.0 for slicc WASIX CPython 3.15: JPEG, PNG (zlib) and FreeType text. Since the Python 3.15 flip (homescoop#761) this is `latest`; the cp314 builds stay on npm by exact version ([release notes](https://github.com/ai-ecoverse/homescoop/blob/main/docs/release-notes/python-3.15.md)). `pip check` accepts it; its wheel tag is `cp315-cp315-wasi_0_0_0_wasm32`.

- **Side modules:**
  - `_imaging`, with libjpeg-turbo 3.2.2 linked in statically; zlib comes from `python.wasm`;
  - `_imagingft`, with FreeType 2.15.0 linked in statically;
  - `_imagingmath` and `_imagingmorph`.
  There's no `_imagingtk` (no Tk on WASIX), `_imagingcms`, `_webp` or `_avif`.
- **Build:** in homescoop's CI from the PyPI sdist against wasix-python 3.15.0-1 (wasix-sysroot 2025.9.30-48).
- **Python range:** `>=3.15.0-1 <3.15.1 || … || >=3.15.29-1 <3.15.30` (3.15.0-1 or any later 3.15 patch release, homescoop#1939).
- **Pillow 13 removals** (see also "What changes for your code" below):
  - Python 3.10 support;
  - saving I-mode images as PNG with clipping;
  - `Image.fromarray(mode=…)` when it changes data types;
  - `Image.Image.get_child_images()`, moved to `ImageFile`;
  - `Image._show`;
  - `ImageCmsProfile.product_name`/`product_info`;
  - `ExifTags.IFD.Makernote`.
  `ImageColor.getcolor()` returns premultiplied values for `RGBa`/`La`. See Pillow's 13.0.0 release notes.

## What changes in Pillow 13.1

- **Security:** 66 fixes, one critical and six high. Many are about opening images from other people, such as JPEG, TIFF, PSD, IPTC and FlashPix files. Those in libtiff, OpenJPEG, libwebp and libavif don't concern this build, which has none of them.
- **`Image.quantize()` picks other colours:** its default method is now `FASTOCTREE`. For the old result, pass `method=Image.Quantize.MEDIANCUT`. Saving as GIF and `convert("P", palette=Image.Palette.ADAPTIVE)` are as before.
- **Text can be narrower:** kerning now has its full size in fonts with a `kern` table, such as Arial and DejaVu Sans.
- **Half-transparent text** on an RGB image (`ImageDraw.Draw(im, "RGBA")`) is blended; before, it was opaque.
- **BMP files keep the alpha channel** of RGBA images.
- **`crop()` rounds** coordinates that end in .5 up, no longer to the nearest even number.
- **16-bit images** (`I;16`) can be blurred, reduced and filtered by rank.
- **Deprecated:** lists as the value of `putpixel()`. Use tuples; lists stop working in Pillow 15.

All changes: [Pillow's 13.1.0 release notes](https://pillow.readthedocs.io/en/stable/releasenotes/13.1.0.html).

## What changes for your code (Pillow 13 after 12.3)

- **Security fixes in 13.0.0:** two critical, thirteen high, among them a JPEG decoder overflow and stale image storage after a mode change.
- **Removed:**
  - `Image.Image.get_child_images()`, now on `ImageFile.ImageFile`;
  - `Image._show` (use `ImageShow.show`);
  - `ImageCms.ImageCmsProfile.product_name` and `.product_info`;
  - `ExifTags.IFD.Makernote` (use `MakerNote`);
  - `Image.fromarray(mode=...)` no longer converts data types.
- **Changed:**
  - I-mode images saved as PNG no longer clip quietly; convert first;
  - `ImageColor.getcolor()` returns premultiplied values for `RGBa`/`La`.

Details: homescoop's [release notes](https://github.com/ai-ecoverse/homescoop/blob/main/docs/release-notes/python-3.15.md).
