#!/usr/bin/env bash
# pam_slicc.so for aarch64 glibc and musl guests, cross-compiled with zig cc.
set -euo pipefail
ROOT="${HOMESCOOP_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}"
export HOMESCOOP_ROOT="$ROOT"
# shellcheck source=../../scripts/build-common.sh
source "$ROOT/scripts/build-common.sh"
homescoop_load_recipe pam-slicc

ZIG="${ZIG:-zig}"
command -v "$ZIG" >/dev/null || { echo "pam-slicc: needs zig (brew install zig)" >&2; exit 1; }
TARBALL="$WORK/Linux-PAM-1.7.0.tar.xz"
PAMSRC="$WORK/Linux-PAM-1.7.0"
homescoop_fetch "$SRC_URL" "$SRC_SHA" "$TARBALL"
[[ -d "$PAMSRC" ]] || tar -xJf "$TARBALL" -C "$WORK"
INC="$PAMSRC/libpam/include"

build() {
  local triple="$1" dir="$2" out stub
  out="$HOMESCOOP_PKG/package/lib/$dir/security"
  stub="$WORK/pam-slicc-$dir"
  mkdir -p "$out" "$stub"
  "$ZIG" cc -target "$triple" -shared -fPIC -O2 -Wl,-soname,libpam.so.0 \
    -o "$stub/libpam.so.0" "$HOMESCOOP_PKG/src/libpam-stub.c"
  "$ZIG" cc -target "$triple" -shared -fPIC -O2 -Wall -Wextra -Werror \
    -fvisibility=hidden -I"$INC" -s -Wl,-soname,pam_slicc.so \
    -o "$out/pam_slicc.so" "$HOMESCOOP_PKG/src/pam_slicc.c" "$stub/libpam.so.0"
  echo "== pam-slicc: $triple → $out/pam_slicc.so ($(wc -c < "$out/pam_slicc.so") bytes)"
}

build aarch64-linux-gnu.2.17 aarch64-linux-gnu
build aarch64-linux-musl aarch64-linux-musl
( cd "$HOMESCOOP_PKG/package" && shasum -a 256 lib/*/security/pam_slicc.so > lib/SHA256SUMS )
cat "$HOMESCOOP_PKG/package/lib/SHA256SUMS"
