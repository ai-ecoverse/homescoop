#!/usr/bin/env bash
set -euo pipefail
SRC="$1"
WORK="$2"
COUNT="$3"
shift 3
HERE="$(cd "$(dirname "$0")" && pwd)"
TARGET="$WORK/kido-blocks-target"
CRATE="$WORK/kido-blocks-interpreter"
rm -rf "$TARGET" "$CRATE"
mkdir -p "$SRC/crates/kirito/examples" "$CRATE/src"
cp "$HERE/blocks.rs" "$SRC/crates/kirito/examples/blocks.rs"
cp "$HERE/interpreter.rs" "$CRATE/src/lib.rs"
cat >"$CRATE/Cargo.toml" <<EOF
[package]
name = "interpreter"
version = "0.0.0"
edition = "2021"

[lib]
crate-type = ["cdylib"]

[dependencies]
kido-arm64-core = { path = "$SRC/crates/arm64-core" }

[workspace]
EOF
export CARGO_TARGET_DIR="$TARGET"
(cd "$SRC" && "$@" build --release --locked -p kido-kirito --example blocks)
(cd "$CRATE" && "$@" build --release --target wasm32-unknown-unknown)
for mode in int mem simd fp mix; do
  node "$HERE/run.mjs" "$TARGET/release/examples/blocks" "$TARGET/wasm32-unknown-unknown/release/interpreter.wasm" "$mode" 20270101 "$COUNT"
done
echo "kido-blocks: PASS all"
