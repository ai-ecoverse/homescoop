#!/usr/bin/env bash
# wine64-fs build.sh: Kron4ek's wine-10.0-amd64-wow64.tar.xz, without its
# i386 parts, as layer/wine64.erofs (scripts/erofs-layer.sh), and
# package/LICENSE from Wine's own 10.0 source release. Nothing compiles but
# the pinned erofs-utils. Needs python3, node, curl and shasum.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="${HOMESCOOP_ROOT:-$(cd "$HERE/../.." && pwd)}"
export HOMESCOOP_ROOT="$ROOT"
# shellcheck source=../../scripts/build-common.sh
source "$ROOT/scripts/build-common.sh"
homescoop_load_recipe wine64-fs
homescoop_load_recipe wine64-fs --source wine_src

TB="$WORK/wine-$VERSION-amd64-wow64.tar.xz"
SRC_TB="$WORK/wine-$VERSION.tar.xz"
homescoop_fetch "$SRC_URL" "$SRC_SHA" "$TB"
homescoop_fetch "$WINE_SRC_URL" "$WINE_SRC_SHA" "$SRC_TB"

rm -rf "$HERE/package/layer"
mkdir -p "$HERE/package/layer"
IMG="$HERE/package/layer/wine64.erofs"
read -r size unpacked < <(bash "$ROOT/scripts/erofs-layer.sh" "$IMG" wine64 --tar "$TB" --strip 1 \
  --exclude 'lib/wine/i386-*')
sha="$(shasum -a 256 "$IMG" | cut -d' ' -f1)"
chmod 644 "$IMG"

eval "$(bash "$ROOT/scripts/install-erofs-utils.sh" "$WORK/tools")"
# dump.erofs exits 0 for a path it can't find; its "Path :" line says it did.
layer_has() { dump.erofs --path="$1" "$IMG" 2>&1 | grep '^Path : ' >/dev/null; }
for f in bin/wine bin/wineserver bin/wineboot lib/wine/x86_64-unix/ntdll.so lib/wine/x86_64-windows/ntdll.dll lib/wine/x86_64-windows/kernel32.dll lib/wine/x86_64-windows/cmd.exe share/wine/wine.inf; do
  layer_has "/$f" || { echo "wine64-fs: $f is not in the layer" >&2; exit 1; }
done
if layer_has /lib/wine/i386-windows || layer_has /lib/wine/i386-unix; then
  echo "wine64-fs: lib/wine/i386-windows is in the layer" >&2; exit 1
fi
[[ "$(dump.erofs --cat --path=/bin/wine "$IMG" | head -c 4 | od -An -c | tr -d ' ')" == '177ELF' ]] || { echo "wine64-fs: bin/wine is not an ELF" >&2; exit 1; }

LIC="$WORK/wine64-fs-licences"
rm -rf "$LIC"
mkdir -p "$LIC"
tar -xJf "$SRC_TB" -C "$LIC" "wine-$VERSION/LICENSE" "wine-$VERSION/COPYING.LIB" "wine-$VERSION/AUTHORS" "wine-$VERSION/VERSION"
[[ "$(cat "$LIC/wine-$VERSION/VERSION")" == "Wine version $VERSION" ]] || { echo "wine64-fs: the source release is $(cat "$LIC/wine-$VERSION/VERSION")" >&2; exit 1; }
homescoop_stage_licenses "$LIC/wine-$VERSION/LICENSE" "$LIC/wine-$VERSION/COPYING.LIB" "$LIC/wine-$VERSION/AUTHORS"
chmod 644 "$HERE/package/LICENSE"

node - "$HERE/package/package.json" "$size" "$sha" "$unpacked" <<'JS'
const { readFileSync } = require('node:fs');
const [pkgPath, size, sha256, unpacked] = process.argv.slice(2);
const layer = JSON.parse(readFileSync(pkgPath, 'utf8')).slicc?.layer ?? {};
const got = { size: Number(size), sha256, unpacked: Number(unpacked) };
const want = { size: layer.size, sha256: layer.sha256, unpacked: layer.unpacked };
if (JSON.stringify(got) !== JSON.stringify(want)) {
  console.error(`wine64-fs: the layer is ${JSON.stringify(got)}; package.json slicc.layer says ${JSON.stringify(want)}`);
  process.exit(1);
}
JS
homescoop_assert_no_package_links "$HERE/package"
echo "== wine64-fs $VERSION: layer/wine64.erofs $size bytes (sha256 $sha), $unpacked bytes of files"
