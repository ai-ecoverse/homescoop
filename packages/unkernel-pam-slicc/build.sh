#!/usr/bin/env bash
# pam_slicc.so for aarch64 glibc and musl guests, cross-compiled with the
# recipe's pinned zig cc (scripts/install-zig.sh); no emsdk (emsdk: false).
set -euo pipefail
ROOT="${HOMESCOOP_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}"
export HOMESCOOP_ROOT="$ROOT"
# shellcheck source=../../scripts/build-common.sh
source "$ROOT/scripts/build-common.sh"
homescoop_load_recipe unkernel-pam-slicc

eval "$(bash "$ROOT/scripts/install-zig.sh" unkernel-pam-slicc "$WORK/zig")"
TARBALL="$WORK/Linux-PAM-1.7.0.tar.xz"
PAMSRC="$WORK/Linux-PAM-1.7.0"
homescoop_fetch "$SRC_URL" "$SRC_SHA" "$TARBALL"
rm -rf "$PAMSRC"
tar -xJf "$TARBALL" -C "$WORK"
INC="$PAMSRC/libpam/include"

rm -rf "$HOMESCOOP_PKG/package/lib"
build() {
  local triple="$1" dir="$2" out stub
  out="$HOMESCOOP_PKG/package/lib/$dir/security"
  stub="$WORK/unkernel-pam-slicc-$dir"
  rm -rf "$stub"
  mkdir -p "$out" "$stub"
  zig cc -target "$triple" -shared -fPIC -O2 -Wl,-soname,libpam.so.0 \
    -o "$stub/libpam.so.0" "$HOMESCOOP_PKG/src/libpam-stub.c"
  zig cc -target "$triple" -shared -fPIC -O2 -Wall -Wextra -Werror \
    -fvisibility=hidden -I"$INC" -s -Wl,-soname,pam_slicc.so \
    -o "$out/pam_slicc.so" "$HOMESCOOP_PKG/src/pam_slicc.c" "$stub/libpam.so.0"
  echo "== unkernel-pam-slicc: $triple → lib/$dir/security/pam_slicc.so ($(wc -c < "$out/pam_slicc.so") bytes)"
}

build aarch64-linux-gnu.2.17 aarch64-linux-gnu
build aarch64-linux-musl aarch64-linux-musl
for prefix in "$WORK" "$ROOT" "$HOME"; do
  if grep -qaF "$prefix" "$HOMESCOOP_PKG"/package/lib/*/security/pam_slicc.so; then
    echo "unkernel-pam-slicc: build path $prefix leaked into pam_slicc.so" >&2
    exit 1
  fi
done
( cd "$HOMESCOOP_PKG/package" && shasum -a 256 lib/*/security/pam_slicc.so > lib/SHA256SUMS )
cat "$HOMESCOOP_PKG/package/lib/SHA256SUMS"
