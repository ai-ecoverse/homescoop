#!/usr/bin/env bash
# kido's Darwin image, repackaged for kido-wasm (recipe notes): fetch the
# pinned image manifest and its three layers from ghcr.io by digest, pack
# them into share/darwin (pack.mjs), and stage kido-sh/darwin's licensing.
# Node only: no emsdk, no compiler.
set -euo pipefail
ROOT="${HOMESCOOP_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}"
export HOMESCOOP_ROOT="$ROOT"
# shellcheck source=../../scripts/build-common.sh
source "$ROOT/scripts/build-common.sh"
homescoop_load_recipe kido-darwin
for key in disk kernel initrd licensing; do
  homescoop_load_recipe kido-darwin --source "$key"
done

LAYERS="$WORK/kido-darwin-$VERSION-layers"
mkdir -p "$LAYERS"
homescoop_fetch "$SRC_URL" "$SRC_SHA" "$LAYERS/$SRC_SHA"
homescoop_fetch "$DISK_URL" "$DISK_SHA" "$LAYERS/$DISK_SHA"
homescoop_fetch "$KERNEL_URL" "$KERNEL_SHA" "$LAYERS/$KERNEL_SHA"
homescoop_fetch "$INITRD_URL" "$INITRD_SHA" "$LAYERS/$INITRD_SHA"
node -e '
  const [file, ...want] = process.argv.slice(1);
  const m = JSON.parse(require("fs").readFileSync(file, "utf8"));
  const got = m.layers.map((l) => l.digest.replace(/^sha256:/, "")).sort();
  if (JSON.stringify(got) !== JSON.stringify(want.sort())) {
    console.error(`kido-darwin: the image manifest lists ${got.join(", ")}, the recipe pins ${want.join(", ")}`);
    process.exit(1);
  }' "$LAYERS/$SRC_SHA" "$DISK_SHA" "$KERNEL_SHA" "$INITRD_SHA"

OUT="$HOMESCOOP_PKG/package/share/darwin"
rm -rf "$HOMESCOOP_PKG/package/share"
node "$HOMESCOOP_PKG/pack.mjs" "$LAYERS" "$OUT"

LIC_TB="$WORK/kido-sh-darwin-$LICENSING_SHA.tar.gz"
LIC_DIR="$WORK/kido-darwin-$VERSION-licensing"
homescoop_fetch "$LICENSING_URL" "$LICENSING_SHA" "$LIC_TB"
rm -rf "$LIC_DIR"
mkdir -p "$LIC_DIR"
mapfile -t LIC_FILES < <(tar -tzf "$LIC_TB" | grep -E '^[^/]+/(LICENSING\.md|NOTICE|LICENSES/[^/]+\.txt)$')
tar -xzf "$LIC_TB" -C "$LIC_DIR" --strip-components=1 "${LIC_FILES[@]}"
for f in LICENSING.md NOTICE; do
  test -s "$LIC_DIR/$f" || { echo "kido-darwin: no $f in kido-sh/darwin" >&2; exit 1; }
done
cp "$LIC_DIR/LICENSING.md" "$HOMESCOOP_PKG/package/LICENSE"
cp "$LIC_DIR/NOTICE" "$HOMESCOOP_PKG/package/NOTICE"
mkdir -p "$HOMESCOOP_PKG/package/share/licenses"
cp "$LIC_DIR"/LICENSES/*.txt "$HOMESCOOP_PKG/package/share/licenses/"
echo "== kido-darwin: $(find "$OUT/chunks" -type f | wc -l | tr -d ' ') chunks, $(du -sk "$OUT" | cut -f1) KiB in share/darwin; $(ls "$HOMESCOOP_PKG/package/share/licenses" | wc -l | tr -d ' ') licence texts"
