#!/usr/bin/env bash
# qpdf: qpdf, fix-qdf, zlib-flate (emcmake, static libqpdf, native crypto).
set -euo pipefail
ROOT="${HOMESCOOP_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}"
# shellcheck source=../../scripts/build-common.sh
source "$ROOT/scripts/build-common.sh"
homescoop_load_recipe qpdf

TB="$WORK/qpdf-$VERSION.tar.gz"
SRC="$WORK/qpdf-$VERSION"
BLD="$WORK/qpdf-build"
PROGS=(qpdf fix-qdf zlib-flate)

homescoop_fetch "$SRC_URL" "$SRC_SHA" "$TB"
if [[ -n "${FORCE:-}" ]]; then rm -rf "$SRC" "$BLD"; fi
homescoop_extract "$TB" "$SRC"
homescoop_apply_patches "$SRC"

test -f "$PREFIX/include/zlib.h" || { echo "missing zlib in PREFIX=$PREFIX" >&2; exit 1; }
test -f "$PREFIX/include/jpeglib.h" || { echo "missing jpeg in PREFIX=$PREFIX" >&2; exit 1; }

SLICC_A="$WORK/libslicc-qpdf.a"
eval "$(bash "$ROOT/scripts/emscripten-tree.sh" "$WORK/qpdf-em")"
patch -d "$EMSCRIPTEN_TREE" -p1 --batch --no-backup-if-mismatch -s < "$ROOT/packages/wasm-emscripten/package-patches/0014-libfs-symloop.patch"
if find "$EMSCRIPTEN_TREE" -name '*.rej' -o -name '*.orig' | grep -q .; then
  echo "qpdf: package patch leftovers in $EMSCRIPTEN_TREE" >&2
  exit 1
fi
grep -q 'nlinks <= {{{ cDefs.SYMLOOP_MAX }}}' "$EMSCRIPTEN_TREE/src/lib/libfs.js"
export EM_CONFIG="$EMSCRIPTEN_TREE_CONFIG"
unset EM_CACHE
export PATH="$EMSCRIPTEN_TREE:$PATH"
[[ "$(command -v emcc)" == "$EMSCRIPTEN_TREE/emcc" && "$(command -v emcmake)" == "$EMSCRIPTEN_TREE/emcmake" ]] || { echo "qpdf-toolchain: FAIL emcc is $(command -v emcc), not $EMSCRIPTEN_TREE/emcc" >&2; exit 1; }
EMV="$(emcc -dumpversion)"
[[ "$EMV" == 6.0.9* ]] || { echo "qpdf-toolchain: FAIL emcc -dumpversion is $EMV, not 6.0.9 (homescoop#1354)" >&2; exit 1; }
echo "qpdf-toolchain: PASS emscripten $EMV on $("$EMSDK_RELEASE_LLVM/clang" --version | head -1)"
homescoop_slicc_archive "$SLICC_A" gaps
# qpdf recurses deeply on nested PDF objects; 1 MiB matches binutils.
export HOMESCOOP_EM_CLI_LDFLAGS_EXTRA="-sSTACK_SIZE=1048576 -sINVOKE_RUN=0 -sEXPORTED_RUNTIME_METHODS=FS,callMain -lnodefs.js"
EXE_LDFLAGS="$(homescoop_slicc_keep_exports) $(homescoop_em_cli_ldflags) -fwasm-exceptions -Wl,--whole-archive $SLICC_A -Wl,--no-whole-archive"
JOBS="${HOMESCOOP_JOBS:-$(nproc 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null || echo 4)}"

if [[ ! -f "$BLD/qpdf/qpdf.wasm" || -n "${FORCE:-}" ]]; then
  echo "== qpdf: emcmake (static, native crypto, zlib/jpeg from PREFIX)"
  rm -rf "$BLD"
  # Point the find_path/find_library fallbacks at PREFIX, with no
  # pkg-config at all: Emscripten.cmake resets PKG_CONFIG_LIBDIR to the emsdk
  # sysroot, whose zlib.pc (Libs: -sUSE_ZLIB) exists once any build on the
  # machine used the zlib port, and then qpdf links no zlib (homescoop#1354).
  env PKG_CONFIG_LIBDIR=/nonexistent PKG_CONFIG_PATH= \
    emcmake cmake -S "$SRC" -B "$BLD" -G "Unix Makefiles" \
      -DPKG_CONFIG_EXECUTABLE=/usr/bin/false \
      -DCMAKE_BUILD_TYPE=Release \
      -DCMAKE_C_FLAGS_RELEASE=-DNDEBUG \
      -DCMAKE_CXX_FLAGS_RELEASE=-DNDEBUG \
      -DCMAKE_C_FLAGS="-O2 -fwasm-exceptions" \
      -DCMAKE_CXX_FLAGS="-O2 -fwasm-exceptions" \
      -DCMAKE_EXE_LINKER_FLAGS="$EXE_LDFLAGS" \
      -DBUILD_SHARED_LIBS=OFF -DBUILD_STATIC_LIBS=ON \
      -DUSE_IMPLICIT_CRYPTO=OFF -DREQUIRE_CRYPTO_NATIVE=ON \
      -DBUILD_DOC=OFF -DINSTALL_EXAMPLES=OFF -DSTATIC_JPEG=ON \
      -DZLIB_H_PATH="$PREFIX/include" -DZLIB_LIB_PATH="$PREFIX/lib/libz.a" \
      -DLIBJPEG_H_PATH="$PREFIX/include" -DLIBJPEG_LIB_PATH="$PREFIX/lib/libjpeg.a"
  emmake make -C "$BLD" -j"$JOBS" "${PROGS[@]}"
fi

QPDF_CACHE="$BLD/CMakeCache.txt"
test -f "$QPDF_CACHE" || { echo "qpdf-deps: FAIL no $QPDF_CACHE" >&2; exit 1; }
if grep -Eq '^pc_(zlib|libjpeg)_FOUND:INTERNAL=1$' "$QPDF_CACHE"; then
  echo "qpdf-deps: FAIL pkg-config found $(grep -Eo '^pc_(zlib|libjpeg)_FOUND:INTERNAL=1' "$QPDF_CACHE" | tr '\n' ' ')in $QPDF_CACHE (homescoop#1354)" >&2
  exit 1
fi
for p in "${PROGS[@]}"; do
  dir="$BLD/qpdf"
  [[ "$p" == zlib-flate ]] && dir="$BLD/zlib-flate"
  rsp=()
  for f in "$dir/CMakeFiles/$p.dir/link.txt" "$dir/CMakeFiles/$p.dir/linkLibs.rsp"; do
    [[ -f "$f" ]] && rsp+=("$f")
  done
  [[ "${#rsp[@]}" -gt 0 ]] || { echo "qpdf-deps: FAIL no $dir/CMakeFiles/$p.dir/link.txt" >&2; exit 1; }
  for lib in libz.a libjpeg.a; do
    grep -Fq "$PREFIX/lib/$lib" "${rsp[@]}" || { echo "qpdf-deps: FAIL $p links no $PREFIX/lib/$lib (homescoop#1354, #918)" >&2; exit 1; }
  done
done
echo "qpdf-deps: PASS ${PROGS[*]} link $PREFIX/lib/libz.a and $PREFIX/lib/libjpeg.a, no pkg-config module"

for p in "${PROGS[@]}"; do
  dir="$BLD/qpdf"
  [[ "$p" == zlib-flate ]] && dir="$BLD/zlib-flate"
  test -f "$dir/$p.wasm"
  homescoop_stage_cli "$dir" "$p"
done
homescoop_stage_license "$SRC"/LICENSE.txt
cp "$SRC/NOTICE.md" "$HOMESCOOP_PKG/package/NOTICE.md"
mkdir -p "$WORK/notices"
sed -n '/(LICENSE BEGIN)/,/(LICENSE END)/{/(LICENSE/d;s/^ \* \{0,1\}//;s/^ \*$//;s/[[:space:]]*$//;p;}' "$SRC/libqpdf/sha2.c" | sed '/./,$!d' >"$WORK/notices/qpdf-sphlib"
awk '/^\/\/\/\/\/\/\/\/\/\// { n++; next } n == 1 { sub(/^\/\/ ?/, ""); print } n == 2 { exit }' "$SRC/libqpdf/MD5_native.cc" | sed '/./,$!d' >"$WORK/notices/qpdf-md5"
grep -q 'Projet RNRT SAPHIR' "$HOMESCOOP_PKG/package/NOTICE.md" \
  && grep -q 'The above copyright notice and this permission notice shall be included' "$HOMESCOOP_PKG/package/NOTICE.md" \
  && grep -q '^Copyright (c) 2007-2010  Projet RNRT SAPHIR$' "$WORK/notices/qpdf-sphlib" \
  && grep -q '^SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.$' "$WORK/notices/qpdf-sphlib" \
  && grep -q '^Copyright (C) 1991-2, RSA Data Security, Inc. Created 1991. All$' "$WORK/notices/qpdf-md5" \
  && grep -q '^documentation and/or software.$' "$WORK/notices/qpdf-md5" \
  || { echo "qpdf-notices: FAIL NOTICE.md, sha2.c or MD5_native.cc lacks its notice (homescoop#1750)" >&2; exit 1; }
echo "qpdf-notices: PASS NOTICE.md, sphlib (sha2.c) and RSA MD5 (MD5_native.cc) notices"
homescoop_notices_begin "The qpdf, fix-qdf and zlib-flate wasm modules statically link the following."
homescoop_notice "sphlib 3.0 SHA-2 (Projet RNRT SAPHIR, MIT; qpdf's libqpdf/sha2.c, sha2big.c and sph/; see also NOTICE.md)" \
  "$WORK/notices/qpdf-sphlib" -
homescoop_notice "RSA Data Security, Inc. MD5 Message-Digest Algorithm (qpdf's libqpdf/MD5_native.cc is derived from it)" \
  "$WORK/notices/qpdf-md5" -
ZLIB_VER="$(sed -n 's/^#define ZLIB_VERSION "\([0-9.]*\)"$/\1/p' "$PREFIX/include/zlib.h")"
: "${ZLIB_VER:?no ZLIB_VERSION in $PREFIX/include/zlib.h}"
homescoop_notice "zlib $ZLIB_VER (@ai-ecoverse/wasm-zlib)" \
  "https://raw.githubusercontent.com/madler/zlib/v$ZLIB_VER/LICENSE" e32ff4e00d9d94930537635291da39e7e612703334bf6fde8c7f1686fe8a45a2
JPEG_VER="$(sed -n 's/^#define LIBJPEG_TURBO_VERSION  *\([0-9.]*\)$/\1/p' "$PREFIX/include/jconfig.h")"
: "${JPEG_VER:?no LIBJPEG_TURBO_VERSION in $PREFIX/include/jconfig.h}"
JPEG_RAW="https://raw.githubusercontent.com/libjpeg-turbo/libjpeg-turbo/$JPEG_VER"
homescoop_notice "libjpeg-turbo $JPEG_VER (@ai-ecoverse/wasm-libjpeg-turbo)" \
  "$JPEG_RAW/LICENSE.md" ba6bceebcba0fdd35488477c2cca8c4632ce82c74dbfbc87d886ce6fc4433579 \
  "$JPEG_RAW/README.ijg" 75815e3bf6484201a3c3d17a1bbf10f2e8e3237f84df10a2357ea896db2a81d6
homescoop_notice_emscripten
echo "== qpdf: staged → $HOMESCOOP_PKG/package ($VERSION)"
