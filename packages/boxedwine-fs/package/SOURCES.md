# Sources

`fs/TinyCore15Wine11.0-web.zip` is
<https://boxedwine.org/v2/48/TinyCore15Wine11.0-web.zip> (96,629,131 bytes,
sha256 `be55b078d6937d4ad5d0fb45d152307121b193a6e51c43d7cab3ae26e001d64e`)
with one file changed by homescoop on 27 December 2026: in Wine's `wldap32.dll`,
`patches/homescoop/fix-exit-codes.py` turns off a destructor of OpenLDAP's libldap. boxedwine.org no longer has
revision 48; [our release](https://github.com/ai-ecoverse/homescoop/releases/tag/boxedwine-fs-48) has
the unchanged zip. homescoop doesn't build it. Boxedwine's builder makes it, in
[`tools/buildWine`](https://github.com/danoon2/Boxedwine/tree/0fa70a84992fb5bf638f05eaf889e0b465282d90/tools/buildWine)
at danoon2/Boxedwine `0fa70a84` (profile `filesystem_wine11.json`, revision
48). Its parts and their sources:

| Part | In the zip | Source |
| --- | --- | --- |
| Wine 11.0, built for i386 with Boxedwine's patches | `/opt/wine`, the prefix in `/home/username/.wine` | [wine-mirror/wine `db11d0fe`](https://github.com/wine-mirror/wine/tree/db11d0fe6a169c457e23d007e20404643d067aa8) (tag `wine-11.0`), with the patches and operations in `tools/buildWine/wine_builds.json` and `tools/buildWine/patches/` at the Boxedwine commit above |
| The WebGL WineD3D (d3d8, d3d9, ddraw, dxgi, wined3d and friends) | `C:\webgl` | the same Wine commit with the v58 series in `tools/d3dToWebGL/` (`webgl_filesystems.json`) |
| cnc-ddraw 6.9 | `C:\ddraw` | [FunkyFr3sh/cnc-ddraw v6.9.0.0](https://github.com/FunkyFr3sh/cnc-ddraw/tree/v6.9.0.0), with `tools/third_party/cnc-ddraw/patches/` (`filesystem_wine11.json`) |
| The TinyCore base (revision 37) | `/bin`, `/lib`, `/sbin`, `/usr`, `/etc` | `TinyCore15WineBase.zip`, pinned in `wine_builds.json` and no longer on boxedwine.org; the OS is TinyCore Linux 15.x x86 ([sources](http://tinycorelinux.net/15.x/x86/release/src/)) |
| TinyCore extensions (`installed.txt`) | `/usr/local` | `acl attr ca-certificates cabextract expat2 fontconfig freetype gcc_libs glib2 gmp gnutls3.6 gst-plugins-base gstreamer lcms2 libICE libSM libasound libcap liberation-fonts-ttf libffi libidn2 libjpeg-turbo libltdl liblzma libogg libopus libpng libtasn1 libtheora libtiff libunistring libvorbis libxml2 libxslt libzstd mpg123 ncursesw nettle3 p11-kit popt udev-lib`, each from <http://tinycorelinux.net/15.x/x86/tcz/src/> |
| Boxedwine's XF86VidMode gamma bridge | `/usr/local/lib/libXxf86vm.so.1` | `tools/fs_passthrough/x11/Xxf86vm.c` at the Boxedwine commit (GPL-2.0-or-later; `base-build.json` in the zip has the build) |
| GStreamer AVI and WAV parsers, media libraries | `/usr/local/lib/gstreamer-1.0` | `tools/buildWine/build_media_base.py`, `build_wav_base.py` and `build_avi_base.py` at the Boxedwine commit, which pin their upstream sources |

The zip itself carries no licence files (upstream keeps them in separate
release records); `LICENSE` has Wine's licence, the LGPL 2.1, the GPL 2 and cnc-ddraw's MIT notice.

`patches/` has the patches the zip was built with, at the paths they have
in Boxedwine `0fa70a84`: `tools/buildWine/patches/` (applied to Wine as
`tools/buildWine/wine_builds.json` says), the v58 WebGL series in
`tools/d3dToWebGL/` (listed in
`tools/testing/wine/webgl-test-divergences-v58.json`), cnc-ddraw's patch,
and the build profiles `filesystem_wine11.json` and `webgl_filesystems.json`.
`LICENSE` repeats these pointers.

Maintainer decision (Lars, 2026-11-30, homescoop#2265): the upstream source
pointers in SOURCES.md and LICENSE, plus the patches in patches/, are this
package's source provision.
