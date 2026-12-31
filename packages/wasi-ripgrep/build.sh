#!/usr/bin/env bash
# ripgrep for slicc — WASI preview1 (wasm32-wasip1), no Emscripten glue.
set -euo pipefail
ROOT="${HOMESCOOP_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}"
# shellcheck source=../../scripts/build-common.sh
source "$ROOT/scripts/build-common.sh"
homescoop_load_recipe wasi-ripgrep

# Prefer rustup's cargo (wasm32-wasip1 std); fall back to PATH.
export PATH="${CARGO_HOME:-$HOME/.cargo}/bin:${PATH}"
RUST="$(node "$HOMESCOOP_ROOT/scripts/read-recipe.mjs" wasi-ripgrep --field toolchain.rust)"
if ! command -v rustup >/dev/null 2>&1; then
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain none
  export PATH="${CARGO_HOME:-$HOME/.cargo}/bin:${PATH}"
fi
rustup toolchain install "$RUST" --profile minimal --target wasm32-wasip1
CARGO=(cargo "+$RUST")
SYSROOT="$(rustc "+$RUST" --print sysroot)"

case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) sdk_host=linux_x64 ;;
  Darwin-arm64) sdk_host=macos_arm64 ;;
  *) echo "wasi-ripgrep: no wasi-sdk pin for $(uname -sm)" >&2; exit 1 ;;
esac
field() { node "$HOMESCOOP_ROOT/scripts/read-recipe.mjs" wasi-ripgrep --field "$1"; }
HOMESCOOP_WASI_SDK_VERSION="$(field toolchain.wasi-sdk)"
HOMESCOOP_WASI_SDK_SHA="$(field "toolchain.wasi_sdk_sha256_$sdk_host")"
export HOMESCOOP_WASI_SDK_VERSION HOMESCOOP_WASI_SDK_SHA
eval "$(bash "$ROOT/scripts/install-wasi-sdk.sh" "$WORK/$(bash "$ROOT/scripts/install-wasi-sdk.sh" --name)")"
LIBC="$WORK/wasi-ripgrep-libc"
bash "$ROOT/scripts/wasi-libc-paths.sh" "$WASI_SDK_PATH" wasm32-wasip1 \
  "$SYSROOT/lib/rustlib/wasm32-wasip1/lib/self-contained/libc.a" "rust-$RUST" "$LIBC"

OUT="$WORK/wasi-ripgrep-${VER}"
SRC="$WORK/ripgrep-${VER}"
VENDOR="$WORK/ripgrep-${VER}-vendor"
TB="$WORK/ripgrep-${VER}.crate"

if [[ ! -f "$OUT/bin/rg.wasm" || -n "${FORCE:-}" ]]; then
  echo "== wasi-ripgrep: ripgrep@${VER} from the .crate, deps vendored (--locked)"
  rm -rf "$OUT" "$SRC" "$VENDOR"
  mkdir -p "$OUT/bin"
  homescoop_fetch "$SRC_URL" "$SRC_SHA" "$TB"
  tar xzf "$TB" -C "$WORK"
  patch -d "$SRC" -p1 --fuzz=0 --no-backup-if-mismatch < "$HOMESCOOP_PKG/patches/lock-serde_json.patch"
  (cd "$SRC" && "${CARGO[@]}" vendor --locked --versioned-dirs "$VENDOR" >/dev/null)
  # homescoop#168: grep-cli treats stdin as never readable on WASI, so
  # `cmd | rg pat` searched the cwd. patches/ applies to the vendored crate;
  # an empty "files" map makes cargo skip per-file checksums for it only.
  GREP_CLI="$(cd "$VENDOR" && ls -d grep-cli-*)"
  for p in "$HOMESCOOP_PKG"/patches/grep-cli-*.patch; do
    echo "== patch $(basename "$p") → $GREP_CLI"
    patch -d "$VENDOR/$GREP_CLI" -p1 --fuzz=0 --no-backup-if-mismatch < "$p"
  done
  for p in "$HOMESCOOP_PKG"/patches/ripgrep-*.patch; do
    echo "== patch $(basename "$p") → ripgrep-${VER}"
    patch -d "$SRC" -p1 --fuzz=0 --no-backup-if-mismatch < "$p"
  done
  node -e 'const f=process.argv[1];const fs=require("fs");const j=JSON.parse(fs.readFileSync(f));j.files={};fs.writeFileSync(f,JSON.stringify(j))' \
    "$VENDOR/$GREP_CLI/.cargo-checksum.json"
  # Strip at link time — unstripped release is ~22 MB.
  # Keep host paths out of the wasm (panic and log locations).
  (cd "$SRC" && CARGO_TARGET_DIR="$WORK/ripgrep-target" \
    GIT_CEILING_DIRECTORIES="$WORK" \
    RUSTFLAGS="-L native=$LIBC --remap-path-prefix=$VENDOR=/vendor --remap-path-prefix=$SRC=/ripgrep --remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=/cargo --remap-path-prefix=$SYSROOT=/rustc" \
    CARGO_PROFILE_RELEASE_DEBUG=0 CARGO_PROFILE_RELEASE_STRIP=true \
    "${CARGO[@]}" build --release --locked --offline --target wasm32-wasip1 \
      --config 'source.crates-io.replace-with="vendored-sources"' \
      --config "source.vendored-sources.directory=\"$VENDOR\"")
  cp "$WORK/ripgrep-target/wasm32-wasip1/release/rg.wasm" "$OUT/bin/rg.wasm"
fi
test -f "$OUT/bin/rg.wasm"
grep -qaF /proc/self/cwd "$OUT/bin/rg.wasm" \
  || { echo "wasi-ripgrep: rg.wasm did not link $LIBC/libc.a" >&2; exit 1; }

homescoop_wasm_opt "$OUT/bin/rg.wasm" wasi-ripgrep --enable-bulk-memory

echo "== wasi-ripgrep: stage bin/rg.wasm"
DEST="$HOMESCOOP_PKG/package/bin"
mkdir -p "$DEST"
cp "$OUT/bin/rg.wasm" "$DEST/rg.wasm"
chmod 755 "$DEST/rg.wasm"

# Licence files from the unpacked .crate.
CRATE_SRC="$SRC"
if [[ -f "$CRATE_SRC/LICENSE-MIT" && -f "$CRATE_SRC/UNLICENSE" ]]; then
  {
    echo "ripgrep is dual-licensed under MIT OR Unlicense."
    echo
    echo "----- LICENSE-MIT -----"
    cat "$CRATE_SRC/LICENSE-MIT"
    echo
    echo "----- UNLICENSE -----"
    cat "$CRATE_SRC/UNLICENSE"
  } > "$HOMESCOOP_PKG/package/LICENSE"
else
  echo "homescoop: no LICENSE-MIT/UNLICENSE in ripgrep-${VER}.crate" >&2
  exit 1
fi

homescoop_notices_begin "rg.wasm (ripgrep $VER, MIT OR Unlicense, see LICENSE) statically links these crates, Rust's standard library and wasi-libc (with homescoop's path lookup)."
HOMESCOOP_CARGO=CARGO homescoop_notice_rust "$SRC" wasm32-wasip1 "$RUST" -- --offline \
  --config 'source.crates-io.replace-with="vendored-sources"' \
  --config "source.vendored-sources.directory=\"$VENDOR\""
homescoop_notice "homescoop: wasi-libc path lookup (scripts/wasi-libc-paths.c, Apache-2.0)" "$HOMESCOOP_ROOT/LICENSE" -

# Refuse host paths in the wasm.
if strings "$DEST/rg.wasm" | grep -E '/Users/|/home/[^/]+/\.cargo' | grep -v 'crate' >/dev/null
then
  # strings can false-positive; only fail on clear absolute build-machine prefixes
  if strings "$DEST/rg.wasm" | grep -E '/Users/[^/]+/Developer|/var/folders/'
  then
    echo "homescoop: host path leaked into rg.wasm" >&2
    exit 1
  fi
fi

echo "== wasi-ripgrep: staged → $HOMESCOOP_PKG/package ($VER)"
