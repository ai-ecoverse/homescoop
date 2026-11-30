#!/usr/bin/env bash
# install-zig.sh <recipe> <dest-dir>: the recipe's pinned Zig for this host
# (toolchain.zig, toolchain.zig_sha256_linux_x64 / _macos_arm64), from
# ziglang.org, sha256-checked, unpacked once into <dest-dir>. Prints the
# exports for eval: PATH, and a Zig cache inside <dest-dir>.
#   eval "$(bash "$ROOT/scripts/install-zig.sh" pam-slicc "$WORK/zig")"
set -euo pipefail
NAME="${1:?usage: install-zig.sh <recipe> <dest-dir>}"
DEST="${2:?usage: install-zig.sh <recipe> <dest-dir>}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) HOST=linux_x64 ARCHIVE=x86_64-linux ;;
  Darwin-arm64) HOST=macos_arm64 ARCHIVE=aarch64-macos ;;
  *) echo "install-zig: no Zig pin for $(uname -s)-$(uname -m)" >&2; exit 1 ;;
esac
field() { node "$ROOT/scripts/read-recipe.mjs" "$NAME" --field "$1"; }
VERSION="$(field toolchain.zig)"
SHA="$(field "toolchain.zig_sha256_$HOST")"
[[ -n "$VERSION" ]] || { echo "install-zig: recipe $NAME has no toolchain.zig" >&2; exit 1; }
[[ "$SHA" =~ ^[0-9a-f]{64}$ ]] || { echo "install-zig: recipe $NAME has no toolchain.zig_sha256_$HOST" >&2; exit 1; }
FILE="zig-$ARCHIVE-$VERSION.tar.xz"
URL="https://ziglang.org/download/$VERSION/$FILE"
DIR="$DEST/zig-$ARCHIVE-$VERSION"
STAMP="$DIR/.homescoop-zig"
if [[ -f "$STAMP" && "$(cat "$STAMP")" == "$URL $SHA" && -x "$DIR/zig" ]]; then
  echo "== install-zig: $DIR already has $FILE" >&2
else
  mkdir -p "$DEST"
  echo "== install-zig: fetch $URL" >&2
  curl -fsSL --retry 5 --retry-all-errors --retry-delay 2 "$URL" -o "$DEST/$FILE.part"
  echo "$SHA  $DEST/$FILE.part" | shasum -a 256 -c - >&2
  rm -rf "$DIR"
  mkdir -p "$DIR"
  tar -xJf "$DEST/$FILE.part" -C "$DIR" --strip-components=1
  rm -f "$DEST/$FILE.part"
  printf '%s %s\n' "$URL" "$SHA" >"$STAMP"
  echo "== install-zig: $FILE → $DIR" >&2
fi
"$DIR/zig" version >&2
printf 'export PATH=%q:"$PATH"\nexport ZIG_GLOBAL_CACHE_DIR=%q\nexport ZIG_LOCAL_CACHE_DIR=%q\n' "$DIR" "$DEST/cache" "$DEST/cache"
