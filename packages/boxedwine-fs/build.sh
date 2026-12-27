#!/usr/bin/env bash
# Boxedwine's Wine 11.0 web filesystem as fs/TinyCore15Wine11.0-web.zip, with
# one DLL changed (fix-exit-codes.py), and a LICENSE assembled from the pinned
# Wine and GNU licence texts. Needs curl, python3, shasum and unzip.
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
python3 "$HOMESCOOP_PKG/fix-exit-codes.py" "$DEST/fs/$HOMESCOOP_TARBALL_NAME"
node -e '
const [zip, manifest] = process.argv.slice(1);
const bytes = require("fs").readFileSync(zip);
const sha256 = require("crypto").createHash("sha256").update(bytes).digest("hex");
const want = JSON.parse(require("fs").readFileSync(manifest, "utf8")).slicc.boxedwine;
if (want.bytes !== bytes.length || want.sha256 !== sha256) throw new Error(`boxedwine-fs: the zip is ${bytes.length} bytes, sha256 ${sha256}; package.json says ${want.bytes}, ${want.sha256}`);
' "$DEST/fs/$HOMESCOOP_TARBALL_NAME" "$DEST/package.json"
size="$(wc -c <"$DEST/fs/$HOMESCOOP_TARBALL_NAME" | tr -d ' ')"

homescoop_load_recipe boxedwine-fs --source boxedwine
BW_COMMIT="$(field sources.boxedwine.commit)"
BW_TGZ="$WORK/boxedwine-$BW_COMMIT.tar.gz"
homescoop_fetch "$BOXEDWINE_SRC_URL" "$BOXEDWINE_SRC_SHA" "$BW_TGZ"
BW_SRC="$WORK/boxedwine-fs-boxedwine-$BW_COMMIT"
rm -rf "$BW_SRC" "$DEST/patches"
mkdir -p "$BW_SRC"
tar -xzf "$BW_TGZ" -C "$BW_SRC" --strip-components=1 \
  "Boxedwine-$BW_COMMIT/tools/buildWine" "Boxedwine-$BW_COMMIT/tools/d3dToWebGL" \
  "Boxedwine-$BW_COMMIT/tools/third_party/cnc-ddraw/patches" "Boxedwine-$BW_COMMIT/tools/testing/wine"
patches=0
while read -r sha path; do
  [[ -n "$path" && "$path" != *..* ]] || { echo "boxedwine-fs: bad filesystem_patches entry '$sha $path'" >&2; exit 1; }
  echo "$sha  $BW_SRC/$path" | shasum -a 256 -c - >/dev/null || { echo "boxedwine-fs: $path at $BW_COMMIT is not sha256 $sha" >&2; exit 1; }
  mkdir -p "$DEST/patches/$(dirname "$path")"
  cp "$BW_SRC/$path" "$DEST/patches/$path"
  chmod 644 "$DEST/patches/$path"
  patches=$((patches + 1))
done < <(node -e 'const j = JSON.parse(process.argv[1]); for (const l of j.filesystem_patches) console.log(l)' "$(node "$ROOT/scripts/read-recipe.mjs" boxedwine-fs --json)")
mkdir -p "$DEST/patches/homescoop"
cp "$HOMESCOOP_PKG/fix-exit-codes.py" "$DEST/patches/homescoop/"
chmod 644 "$DEST/patches/homescoop/fix-exit-codes.py"
find "$DEST/patches" -type d -exec chmod 755 {} +
wanted="$(node -e 'const j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); console.log(j.production_patches.length)' "$BW_SRC/tools/testing/wine/webgl-test-divergences-v58.json")"
for p in $(node -e 'const j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); for (const x of j.production_patches) console.log(x.path)' "$BW_SRC/tools/testing/wine/webgl-test-divergences-v58.json") \
  $(node -e 'const w = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); const out = []; (function walk(o) { if (Array.isArray(o)) o.forEach(walk); else if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) k === "apply_patch" ? out.push("tools/buildWine/patches/" + v) : walk(v); })(w); console.log(out.join("\n"))' "$BW_SRC/tools/buildWine/wine_builds.json") \
  tools/third_party/cnc-ddraw/patches/0001-load-glGetIntegerv-from-opengl32.patch; do
  [[ -f "$DEST/patches/$p" ]] || { echo "boxedwine-fs: $p is applied upstream but not in filesystem_patches" >&2; exit 1; }
done
echo "== boxedwine-fs: $patches files under patches/ ($wanted WebGL patches)"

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
    "as published at $SRC_URL," \
    "with one file changed by homescoop on 27 December 2026: in Wine's wldap32.dll" \
    "(/opt/wine/lib/wine/i386-unix/wldap32.dll.so), patches/homescoop/fix-exit-codes.py" \
    "turns off a destructor." \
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
    "" \
    "Sources. Each part's upstream source (also in SOURCES.md); the patches" \
    "the zip was built with are in patches/, at the paths they have in" \
    "Boxedwine $BW_COMMIT:" \
    "" \
    "- Wine 11.0: https://github.com/wine-mirror/wine/tree/db11d0fe6a169c457e23d007e20404643d067aa8" \
    "  (tag wine-11.0), with patches/tools/buildWine/patches/ applied as" \
    "  patches/tools/buildWine/wine_builds.json says." \
    "- Boxedwine's filesystem builder, profile tools/buildWine/filesystem_wine11.json" \
    "  (revision 48): https://github.com/danoon2/Boxedwine/tree/$BW_COMMIT/tools/buildWine" \
    "- The WebGL WineD3D (C:\\webgl): Wine db11d0fe with the v58 d3dToWebGL series," \
    "  https://github.com/danoon2/Boxedwine/tree/$BW_COMMIT/tools/d3dToWebGL" \
    "  (patches/tools/d3dToWebGL/, listed in" \
    "  patches/tools/testing/wine/webgl-test-divergences-v58.json)." \
    "- cnc-ddraw 6.9: https://github.com/FunkyFr3sh/cnc-ddraw/tree/v6.9.0.0" \
    "  (commit a902db06e9830a9feafda69da05c766a81722b9b), with" \
    "  patches/tools/third_party/cnc-ddraw/patches/." \
    "- The TinyCore Linux 15 base (TinyCore15WineBase.zip, revision 37):" \
    "  http://tinycorelinux.net/15.x/x86/release/src/ and, for each extension" \
    "  in /installed.txt, http://tinycorelinux.net/15.x/x86/tcz/src/" \
    "- The XF86VidMode gamma bridge (/usr/local/lib/libXxf86vm.so.1):" \
    "  https://github.com/danoon2/Boxedwine/blob/$BW_COMMIT/tools/fs_passthrough/x11/Xxf86vm.c" \
    "- The GStreamer media, WAV and AVI parser layers: build_media_base.py," \
    "  build_wav_base.py and build_avi_base.py in" \
    "  https://github.com/danoon2/Boxedwine/tree/$BW_COMMIT/tools/buildWine" \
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
