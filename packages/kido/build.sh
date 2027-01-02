#!/usr/bin/env bash
# kido-wasm from source: the kido-wasm-entry crate for wasm32-unknown-unknown
# (recipe notes). No Emscripten, no glue, no wasm-opt.
set -euo pipefail
ROOT="${HOMESCOOP_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}"
export HOMESCOOP_ROOT="$ROOT"
# shellcheck source=../../scripts/build-common.sh
source "$ROOT/scripts/build-common.sh"
homescoop_load_recipe kido
field() { node "$ROOT/scripts/read-recipe.mjs" kido --field "$1"; }

TARGET=wasm32-unknown-unknown
export PATH="${CARGO_HOME:-$HOME/.cargo}/bin:${PATH}"
RUST="$(field toolchain.rust)"
if ! command -v rustup >/dev/null 2>&1; then
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain none
  export PATH="${CARGO_HOME:-$HOME/.cargo}/bin:${PATH}"
fi
rustup toolchain install "$RUST" --profile minimal --target "$TARGET"
CARGO=(cargo "+$RUST")

COMMIT="$(field source.commit)"
SRC="$WORK/kido-wasm-$COMMIT"
VENDOR="$WORK/kido-wasm-$VERSION-vendor"
TARGET_DIR="$WORK/kido-target"
TB="$WORK/kido-wasm-$COMMIT.tar.gz"
rm -rf "$SRC" "$VENDOR" "$TARGET_DIR"
homescoop_fetch "$SRC_URL" "$SRC_SHA" "$TB"
tar xzf "$TB" -C "$WORK"
test -f "$SRC/Cargo.lock"
homescoop_apply_patches "$SRC"

echo "== kido: vendor crates.io and git dependencies (--locked)"
VENDOR_CONFIG="$WORK/kido-vendor.toml"
(cd "$SRC" && "${CARGO[@]}" vendor --locked --versioned-dirs "$VENDOR" >"$VENDOR_CONFIG")
VENDORED=(--offline --config "$VENDOR_CONFIG")
sed -i.bak "s|directory = \".*\"|directory = \"$VENDOR\"|" "$VENDOR_CONFIG" && rm -f "$VENDOR_CONFIG.bak"

echo "== kido: cargo build ($TARGET, Rust $RUST)"
SYSROOT="$(rustc "+$RUST" --print sysroot)"
(cd "$SRC" && CARGO_TARGET_DIR="$TARGET_DIR" \
  CARGO_PROFILE_RELEASE_DEBUG=false \
  CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS="--remap-path-prefix=$HOME=/home --remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=/cargo --remap-path-prefix=$SYSROOT=/rustc --remap-path-prefix=$WORK=/work --remap-path-prefix=$SRC=/kido-wasm --remap-path-prefix=$VENDOR=/vendor" \
  "${CARGO[@]}" build --release --locked --target "$TARGET" -p kido-wasm-entry "${VENDORED[@]}")
WASM="$TARGET_DIR/$TARGET/release/kido_wasm_entry.wasm"
test -s "$WASM"
node "$HOMESCOOP_PKG/check-abi.mjs" "$WASM" --expect "$HOMESCOOP_PKG/abi.json"
"$HOMESCOOP_PKG/blocks/check.sh" "$SRC" "$WORK" 20000 "${CARGO[@]}" "${VENDORED[@]}" | tee "$WORK/kido-blocks.log"
grep -qx 'kido-blocks: PASS all' "$WORK/kido-blocks.log" || { echo "kido: the random blocks gave no verdict" >&2; exit 1; }
for prefix in "$SRC" "$VENDOR" "$WORK" "$HOME" "${CARGO_HOME:-$HOME/.cargo}" "$SYSROOT"; do
  if grep -qaF "$prefix" "$WASM"; then
    echo "kido: build path $prefix leaked into kido_wasm_entry.wasm" >&2
    exit 1
  fi
done

echo "== kido: stage lib/kido_wasm_entry.wasm"
DEST="$HOMESCOOP_PKG/package/lib"
rm -rf "$DEST"
mkdir -p "$DEST"
cp "$WASM" "$DEST/kido_wasm_entry.wasm"
cp "$HOMESCOOP_PKG/abi.json" "$DEST/abi.json"
cmp -s "$SRC/LICENSE" "$HOMESCOOP_PKG/package/LICENSE" \
  || { echo "kido: package/LICENSE is not kido-wasm $COMMIT's LICENSE" >&2; exit 1; }

homescoop_notices_begin "kido_wasm_entry.wasm (kido-wasm $VERSION, Apache-2.0, see LICENSE) statically links these crates and Rust's standard library."
(cd "$SRC" && CARGO_TARGET_DIR="$TARGET_DIR" HOMESCOOP_CARGO=CARGO homescoop_notice_rust "$SRC" "$TARGET" "$RUST" --root kido-wasm-entry -- "${VENDORED[@]}")
shasum -a 256 "$DEST/kido_wasm_entry.wasm"
echo "OK kido $VERSION (kido-wasm $COMMIT)"
