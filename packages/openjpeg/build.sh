#!/usr/bin/env bash
# openjpeg build.sh — ladder.sh rung_openjpeg (emcmake, codec off).
set -euo pipefail
ROOT="${HOMESCOOP_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}"
# shellcheck source=../../scripts/build-common.sh
source "$ROOT/scripts/build-common.sh"
homescoop_load_recipe openjpeg
SRC_DIR="$WORK/openjpeg-$VERSION"
TARBALL="$WORK/openjpeg-$VERSION.tar.gz"
BUILD="$SRC_DIR/build"

homescoop_fetch "$SRC_URL" "$SRC_SHA" "$TARBALL"
if [[ -n "${FORCE:-}" ]]; then rm -rf "$SRC_DIR"; fi
homescoop_extract "$TARBALL" "$SRC_DIR"
homescoop_apply_patches "$SRC_DIR"

if [[ ! -f "$BUILD/bin/libopenjp2.a" || -n "${FORCE:-}" ]]; then
  echo "== openjpeg: emcmake"
  (
    cd "$SRC_DIR"
    emcmake cmake -S . -B build -G "Unix Makefiles" \
      -DCMAKE_BUILD_TYPE=Release \
      -DBUILD_SHARED_LIBS=OFF \
      -DBUILD_CODEC=OFF \
      -DBUILD_TESTING=OFF
    cmake --build build
  )
fi
test -f "$BUILD/bin/libopenjp2.a"
sz=$(homescoop_require_lib_size "$BUILD/bin/libopenjp2.a")
homescoop_stage_lib "$BUILD/bin/libopenjp2.a" libopenjp2.a
OJ_SUBDIR="openjpeg-${VERSION%.*}"
rm -rf "$HOMESCOOP_PKG/package/include"
for inc in "$HOMESCOOP_PKG/package/include/$OJ_SUBDIR" "$PREFIX/include/$OJ_SUBDIR"; do
  mkdir -p "$inc"
  cp "$SRC_DIR/src/lib/openjp2/openjpeg.h" "$BUILD/src/lib/openjp2/opj_config.h" "$inc/"
done
for pcdir in "$HOMESCOOP_PKG/package/lib/pkgconfig" "$PREFIX/lib/pkgconfig"; do
  mkdir -p "$pcdir"
  cat >"$pcdir/libopenjp2.pc" <<EOF
prefix=\${pcfiledir}/../..
exec_prefix=\${prefix}
libdir=\${prefix}/lib
includedir=\${prefix}/include/$OJ_SUBDIR

Name: libopenjp2
Description: libopenjp2 (homescoop wasm / emscripten)
Version: $VERSION
Cflags: -I\${includedir}
Libs: -L\${libdir} -lopenjp2
EOF
done
homescoop_stage_license "$SRC_DIR"/LICENSE "$SRC_DIR"/COPYING "$SRC_DIR"/COPYING.LIB "$SRC_DIR"/license.txt "$SRC_DIR"/LICENSE.md
echo "== openjpeg: staged ($sz bytes)"
