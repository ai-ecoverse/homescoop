#!/usr/bin/env bash
# wasi-dig: build the in-tree dig command (src/) for wasm32-wasip1
# with homescoop's crates/wasix-net vendored next to it, and stage
# bin/dig.wasm plus THIRD-PARTY-NOTICES.md.
set -euo pipefail
ROOT="${HOMESCOOP_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}"
export HOMESCOOP_ROOT="$ROOT"
# shellcheck source=../../scripts/build-common.sh
source "$ROOT/scripts/build-common.sh"
# No upstream source, so not homescoop_load_recipe (it requires source.url).
HOMESCOOP_PKG="$ROOT/packages/wasi-dig"
field() { node "$ROOT/scripts/read-recipe.mjs" wasi-dig --field "$1"; }
VERSION="$(field version)"
RUST="$(field toolchain.rust)"
TARGET=wasm32-wasip1

SRC="$WORK/wasi-dig-$VERSION"
rm -rf "$SRC"
mkdir -p "$SRC"
cp -R "$HOMESCOOP_PKG/Cargo.toml" "$HOMESCOOP_PKG/Cargo.lock" "$HOMESCOOP_PKG/src" "$SRC/"
homescoop_vendor_crates "$SRC" wasix-net

eval "$(bash "$ROOT/scripts/install-rust.sh" "$RUST" "$WORK/rust-$RUST" "$TARGET")"
CARGO=(cargo)

echo "== wasi-dig: unit tests (host)"
(cd "$SRC" && "${CARGO[@]}" test --locked --release --quiet)

echo "== wasi-dig: build $TARGET with Rust $RUST"
(
  cd "$SRC"
  # Keep host paths out of panic messages.
  RUSTFLAGS="--remap-path-prefix=$SRC=/wasi-dig --remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=/cargo" \
    "${CARGO[@]}" build --locked --release --target "$TARGET"
)
DEST="$HOMESCOOP_PKG/package"
mkdir -p "$DEST/bin"
cp "$SRC/target/$TARGET/release/dig.wasm" "$DEST/bin/dig.wasm"
chmod 755 "$DEST/bin/dig.wasm"

homescoop_notices_begin "dig.wasm (homescoop's own code and crates/wasix-net, Apache-2.0 / MIT OR Apache-2.0) statically links these crates, Rust's standard library and wasi-libc."
homescoop_notice_rust "$SRC" "$TARGET" "$RUST"

if strings "$DEST/bin/dig.wasm" | grep -E '/Users/|/home/runner/|/var/folders/' >/dev/null; then
  echo "homescoop: host path leaked into dig.wasm" >&2
  strings "$DEST/bin/dig.wasm" | grep -E '/Users/|/home/runner/|/var/folders/' | head >&2
  exit 1
fi
shasum -a 256 "$DEST/bin/dig.wasm"
echo "== wasi-dig: staged → $DEST ($VERSION, $(wc -c <"$DEST/bin/dig.wasm" | tr -d ' ') bytes)"
