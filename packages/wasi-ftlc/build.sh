#!/usr/bin/env bash
# FTLC as a WASI preview1 program, built with FTLC (recipe.yaml notes).
set -euo pipefail
ROOT="${HOMESCOOP_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}"
export HOMESCOOP_ROOT="$ROOT"
# shellcheck source=../../scripts/build-common.sh
source "$ROOT/scripts/build-common.sh"
homescoop_load_recipe wasi-ftlc

case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) host=ftlc-x64-linux ;;
  Darwin-arm64) host=ftlc-a64-macos ;;
  *) echo "wasi-ftlc: no FTLC release for $(uname -sm)" >&2; exit 1 ;;
esac

SRC="$WORK/ftlc-$VERSION"
homescoop_fetch "$SRC_URL" "$SRC_SHA" "$WORK/ftlc-$VERSION.tar.gz"
rm -rf "${SRC:?}"
mkdir -p "$SRC"
tar -xzf "$WORK/ftlc-$VERSION.tar.gz" -C "$SRC" --strip-components=1

HOST_SHA="$(awk -v f="$host" '$2 == f { print $1 }' "$SRC/checksums.txt")"
[[ "$HOST_SHA" =~ ^[0-9a-f]{64}$ ]] || { echo "wasi-ftlc: checksums.txt has no $host" >&2; exit 1; }
FTLC="$WORK/$host-$VERSION"
homescoop_fetch "https://github.com/rysana-os/ftlc/releases/download/$VERSION/$host" "$HOST_SHA" "$FTLC"
chmod 755 "$FTLC"
homescoop_apply_patches "$SRC"

# docs/build.md, "Other targets". Relative paths keep the build directory out
# of the bytes.
export FTLC_NOCACHE=1
TARGET=wasm32-wasi
GEN="build/gen/$TARGET"
FLAGS=(-std=c++23 -O3 -w)
FOR=(-DFTL_ARCH_WASM32 -DFTL_OS_WASI -Isrc "-I$GEN")
cd "$SRC"
mkdir -p "$GEN"
echo "== wasi-ftlc: cross compiler ($host → $TARGET)"
"$FTLC" -std=c++23 -O3 src/tools/mkembed.cpp -o build/mkembed
build/mkembed src "$GEN" "$TARGET"
"$FTLC" "${FLAGS[@]}" "${FOR[@]}" src/tools/mkimage.cpp -o build/mkimage
build/mkimage "$GEN/libimage.bin" "$GEN/libimage_embed.cpp"
"$FTLC" "${FLAGS[@]}" "${FOR[@]}" src/unity.cpp -o build/cross
echo "== wasi-ftlc: ftlc.wasm"
build/cross "${FLAGS[@]}" "${FOR[@]}" src/unity.cpp -o build/ftlc.wasm

echo "== wasi-ftlc: ftlc.wasm compiles itself to the same bytes"
node --no-warnings --stack-size=8000 "$HOMESCOOP_PKG/run-wasi.mjs" build/ftlc.wasm "$SRC" \
  "${FLAGS[@]}" "${FOR[@]}" src/unity.cpp -o build/self.wasm
cmp build/ftlc.wasm build/self.wasm

node -e '
  const m = new WebAssembly.Module(require("fs").readFileSync(process.argv[1]));
  const bad = WebAssembly.Module.imports(m).filter((i) => i.module !== "wasi_snapshot_preview1");
  if (bad.length) { console.error("wasi-ftlc: unexpected imports " + bad.map((i) => i.module + "." + i.name).join(" ")); process.exit(1); }
  if (!WebAssembly.Module.exports(m).some((e) => e.name === "_start")) { console.error("wasi-ftlc: no _start export"); process.exit(1); }' build/ftlc.wasm
for prefix in "$WORK" "$HOME" "$ROOT"; do
  if grep -qaF "$prefix" build/ftlc.wasm; then
    echo "homescoop: host path $prefix leaked into ftlc.wasm" >&2
    exit 1
  fi
done

DEST="$HOMESCOOP_PKG/package"
mkdir -p "$DEST/bin"
cp build/ftlc.wasm "$DEST/bin/ftlc.wasm"
chmod 755 "$DEST/bin/ftlc.wasm"
cp LICENSE "$DEST/LICENSE"
homescoop_notices_begin "ftlc.wasm is FTLC $VERSION (MIT; see LICENSE), with homescoop's patch to its WASI runtime (packages/wasi-ftlc/*.patch). FTLC's runtime contains changed code from LLVM libc and Arm Optimized Routines; LICENSE lists the functions."
homescoop_notice "LLVM libc (Apache-2.0 WITH LLVM-exception)" docs/apache-2.0.txt -
homescoop_notice "Arm Optimized Routines (Apache-2.0 WITH LLVM-exception)" docs/apache-2.0.txt -
shasum -a 256 "$DEST/bin/ftlc.wasm"
echo "OK wasi-ftlc $VERSION (ftlc)"
