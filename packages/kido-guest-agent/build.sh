#!/usr/bin/env bash
# slicc-darwin's guest agent and GSS stub for KidoDarwin (arm64 macOS 11
# Mach-O): zig cc compiles, rust-lld links (recipe notes); no emsdk.
set -euo pipefail
ROOT="${HOMESCOOP_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}"
export HOMESCOOP_ROOT="$ROOT"
# shellcheck source=../../scripts/build-common.sh
source "$ROOT/scripts/build-common.sh"
homescoop_load_recipe kido-guest-agent
homescoop_load_recipe kido-guest-agent --source gss
field() { node "$ROOT/scripts/read-recipe.mjs" kido-guest-agent --field "$1"; }

eval "$(bash "$ROOT/scripts/install-zig.sh" kido-guest-agent "$WORK/zig")"
RUST_DIR="$WORK/rust-$(field toolchain.rust)"
eval "$(bash "$ROOT/scripts/install-rust.sh" "$(field toolchain.rust)" "$RUST_DIR")"
LLD="$(find "$RUST_DIR/lib/rustlib" -path '*/bin/rust-lld' -type f | head -1)"
[[ -x "$LLD" ]] || { echo "kido-guest-agent: no rust-lld in $RUST_DIR" >&2; exit 1; }
MINOS="$(field toolchain.minos)"
ZIG_LIB="$(zig env | node -e 'let s="";process.stdin.on("data",(d)=>s+=d).on("end",()=>{const m=/lib_dir[" ]*[:=] *"([^"]+)"/.exec(s);if(!m)process.exit(1);console.log(m[1])})')"
TBD="$ZIG_LIB/libc/darwin/libSystem.tbd"
test -s "$TBD" || { echo "kido-guest-agent: no $TBD" >&2; exit 1; }

B="$WORK/kido-guest-agent-$VERSION"
rm -rf "$B"
mkdir -p "$B/src" "$B/sdk/usr/lib"
homescoop_fetch "$SRC_URL" "$SRC_SHA" "$B/src/agent.c"
homescoop_fetch "$GSS_URL" "$GSS_SHA" "$B/src/gss.c"
cp "$TBD" "$B/sdk/usr/lib/libSystem.tbd"

CFLAGS=(-target "aarch64-macos.$MINOS" -Os -Wall -Wextra -Wno-unused-parameter -Werror
  -ffile-prefix-map="$B/src=/src" -fno-ident)
(cd "$B/src" && zig cc "${CFLAGS[@]}" -c -o "$B/agent.o" agent.c)
(cd "$B/src" && zig cc "${CFLAGS[@]}" -c -o "$B/gss.o" gss.c)
LD=("$LLD" -flavor darwin -arch arm64 -platform_version macos "$MINOS" "$MINOS"
  -syslibroot "$B/sdk" -lSystem -dead_strip -x)
"${LD[@]}" -o "$B/slicc-darwin-agent" "$B/agent.o"
"${LD[@]}" -dylib -install_name /System/Library/Frameworks/GSS.framework/Versions/A/GSS \
  -current_version 1.0 -compatibility_version 1.0 -o "$B/GSS" "$B/gss.o"

node "$HOMESCOOP_PKG/check-macho.mjs" "$B/slicc-darwin-agent" "$B/GSS"
for prefix in "$WORK" "$ROOT" "$HOME"; do
  if grep -qaF "$prefix" "$B/slicc-darwin-agent" "$B/GSS"; then
    echo "kido-guest-agent: build path $prefix leaked into the binaries" >&2
    exit 1
  fi
done

rm -rf "$HOMESCOOP_PKG/package/bin" "$HOMESCOOP_PKG/package/lib"
mkdir -p "$HOMESCOOP_PKG/package/bin" "$HOMESCOOP_PKG/package/lib"
install -m 755 "$B/slicc-darwin-agent" "$HOMESCOOP_PKG/package/bin/slicc-darwin-agent"
install -m 755 "$B/GSS" "$HOMESCOOP_PKG/package/lib/GSS"
(cd "$HOMESCOOP_PKG/package" && shasum -a 256 bin/slicc-darwin-agent lib/GSS > SHA256SUMS)
cat "$HOMESCOOP_PKG/package/SHA256SUMS"
