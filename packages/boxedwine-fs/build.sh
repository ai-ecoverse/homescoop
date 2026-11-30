#!/usr/bin/env bash
# Boxedwine's Wine 11.0 web filesystem, repackaged byte for byte as
# fs/TinyCore15Wine11.0-web.zip, with a LICENSE assembled from the pinned
# Wine and GNU licence texts. Needs curl, shasum and unzip.
set -euo pipefail
ROOT="${HOMESCOOP_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}"
export HOMESCOOP_ROOT="$ROOT"
# shellcheck source=../../scripts/build-common.sh
source "$ROOT/scripts/build-common.sh"
homescoop_load_recipe boxedwine-fs
field() { node "$ROOT/scripts/read-recipe.mjs" boxedwine-fs --field "$1"; }

ZIP="$WORK/boxedwine-fs-$VERSION-$HOMESCOOP_TARBALL_NAME"
homescoop_fetch "$SRC_URL" "$SRC_SHA" "$ZIP"
size="$(wc -c <"$ZIP" | tr -d ' ')"
[[ "$size" == "$(field source.size)" ]] || { echo "boxedwine-fs: $size bytes, the recipe pins $(field source.size)" >&2; exit 1; }
[[ "$(unzip -p "$ZIP" version.txt | tr -d '\r\n')" == "$VERSION" ]] || { echo "boxedwine-fs: version.txt is not $VERSION" >&2; exit 1; }
[[ "$(unzip -p "$ZIP" wineVersion.txt | tr -d '\r\n')" == "11.0" ]] || { echo "boxedwine-fs: wineVersion.txt is not 11.0" >&2; exit 1; }
for member in opt/wine/bin/wine opt/wine/bin/wineserver home/username/.wine/system.reg; do
  unzip -l "$ZIP" "$member" >/dev/null || { echo "boxedwine-fs: the zip has no $member" >&2; exit 1; }
done

DEST="$HOMESCOOP_PKG/package"
rm -rf "$DEST/fs"
mkdir -p "$DEST/fs"
cp "$ZIP" "$DEST/fs/$HOMESCOOP_TARBALL_NAME"
chmod 644 "$DEST/fs/$HOMESCOOP_TARBALL_NAME"

WINE=https://raw.githubusercontent.com/wine-mirror/wine/db11d0fe6a169c457e23d007e20404643d067aa8
BOXEDWINE=https://raw.githubusercontent.com/danoon2/Boxedwine/0fa70a84992fb5bf638f05eaf889e0b465282d90
mkdir -p "$WORK/notices"
fetch_text() {
  local out="$WORK/notices/$2-$(basename "$1")"
  homescoop_fetch "$1" "$2" "$out" >&2
  printf '%s' "$out"
}
wine_license="$(fetch_text "$WINE/LICENSE" ae025f125a5d639f0f7abe5146efa1e3d7453cc10b744b2910806fa3f46626ef)"
lgpl="$(fetch_text "$WINE/COPYING.LIB" e237fa56668030e928551ddd60f05df5fe957f75eab874bbd017e085ed722e7c)"
gpl="$(fetch_text "$BOXEDWINE/license.txt" 32b1062f7da84967e7019d01ab805935caa7ab7321a7ced0e30ebe75e5df1670)"
cnc="$(fetch_text https://raw.githubusercontent.com/FunkyFr3sh/cnc-ddraw/v6.9.0.0/LICENSE a705144535bbfccc05e8310c4f8ab5f0b6f0ec2c9371b76ca5a522cf90e031f5)"
{
  printf '%s\n' \
    "fs/$HOMESCOOP_TARBALL_NAME is Boxedwine's Wine 11.0 web filesystem, revision $VERSION," \
    "as published at $SRC_URL." \
    "It is an aggregate of separately licensed programs, each under its own licence:" \
    "" \
    "- Wine 11.0 (/opt/wine, and the prefix in /home/username/.wine):" \
    "  LGPL-2.1-or-later, below." \
    "- The TinyCore Linux 15 userland and libraries (/bin, /lib, /usr, /usr/local):" \
    "  mostly GPL-2.0 and LGPL-2.1 (the texts below), and other free licences," \
    "  per package." \
    "- cnc-ddraw 6.9 (C:\\ddraw\\ddraw.dll): MIT, below. The shaders in" \
    "  C:\\ddraw\\Shaders are libretro's glsl-shaders, each under the licence" \
    "  in its own header." \
    "- The WebGL WineD3D build in C:\\webgl: LGPL-2.1-or-later, as Wine." \
    "" \
    "SOURCES.md says where each part's source is." \
    "" \
    "================================================================================" \
    "Wine"
  printf '================================================================================\n\n'
  cat "$wine_license"
  printf '\n================================================================================\nGNU Lesser General Public License, version 2.1 (Wine'"'"'s COPYING.LIB)\n================================================================================\n\n'
  cat "$lgpl"
  printf '\n================================================================================\nGNU General Public License, version 2\n================================================================================\n\n'
  cat "$gpl"
  printf '\n================================================================================\ncnc-ddraw (FunkyFr3sh/cnc-ddraw v6.9.0.0 LICENSE)\n================================================================================\n\n'
  cat "$cnc"
} >"$DEST/LICENSE"
chmod 644 "$DEST/LICENSE"
homescoop_assert_no_package_links "$DEST"
echo "== boxedwine-fs $VERSION: fs/$HOMESCOOP_TARBALL_NAME, $size bytes"
