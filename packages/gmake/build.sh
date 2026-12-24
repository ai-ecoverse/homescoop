#!/usr/bin/env bash
# GNU make 4.4.1 — host body (port of slicc-emscripten/build-wasm-make.sh).
set -euo pipefail
ROOT="${HOMESCOOP_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}"
# shellcheck source=../../scripts/build-common.sh
source "$ROOT/scripts/build-common.sh"
homescoop_load_recipe gmake
source "$ROOT/scripts/emscripten-6-env.sh" gmake "$WORK/gmake-em"
export HOMESCOOP_LOCAL_TIME=1
SRC_DIR="$WORK/make-$VERSION"
TARBALL="$WORK/make-$VERSION.tar.gz"

homescoop_fetch "$SRC_URL" "$SRC_SHA" "$TARBALL"
if [[ -n "${FORCE:-}" ]]; then rm -rf "$SRC_DIR"; fi
homescoop_extract "$TARBALL" "$SRC_DIR"
homescoop_apply_patches "$SRC_DIR"

SLICC_A="$WORK/libslicc-make.a"
homescoop_slicc_archive "$SLICC_A" make

export HOMESCOOP_EM_CLI_LDFLAGS_EXTRA="-sSTACK_SIZE=1048576 -sFORCE_FILESYSTEM=1 -sINVOKE_RUN=0 -sEXPORTED_RUNTIME_METHODS=FS,callMain -lnodefs.js"
CLI_LDFLAGS="$(homescoop_em_cli_ldflags)"
# Archive + force signal exports (realm calls them from JS).
MAKE_LIBS="$(homescoop_slicc_keep_exports) $(homescoop_slicc_keep_spawn) -Wl,--whole-archive $SLICC_A -Wl,--no-whole-archive"

if [[ ! -f "$SRC_DIR/make" && ! -f "$SRC_DIR/make.js" || -n "${FORCE:-}" ]]; then
  echo "== gmake: emconfigure + emmake"
  (
    cd "$SRC_DIR"
    if [[ -f Makefile ]]; then
      make distclean >/dev/null 2>&1 || true
    fi
    emconfigure ./configure --host=wasm32-unknown-emscripten \
      --disable-nls --without-guile --disable-load --without-customs \
      LDFLAGS="$CLI_LDFLAGS"
    perl -pi -e 's/^#define MAKE_CXX ".*"$/#define MAKE_CXX "c++"/' src/config.h
    grep -qx '#define MAKE_CXX "c++"' src/config.h
    homescoop_scrub_build_paths src/config.h
    homescoop_fix_darwin_ar Makefile
    # main_envp provides real main; rename make's main.
    emmake make -j"${HOMESCOOP_JOBS:-$(nproc 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null || echo 4)}" \
      CPPFLAGS="-Dmain=slicc_tool_main" \
      LIBS="$MAKE_LIBS"
  )
fi
test -f "$SRC_DIR/make" || test -f "$SRC_DIR/make.js"
node "$HOMESCOOP_PKG/check-exec-imports.mjs" "$SRC_DIR/make.wasm"
homescoop_stage_cli "$SRC_DIR" make
node "$ROOT/scripts/gate.mjs" musl-qsort -- node "$ROOT/scripts/musl-qsort.mjs" "$HOMESCOOP_PKG/package/bin/make.wasm"
node "$ROOT/scripts/gate.mjs" stack-first -- node "$ROOT/scripts/stack-first.mjs" "$HOMESCOOP_PKG"/package/bin/*.wasm
homescoop_stage_license "$SRC_DIR"/LICENSE "$SRC_DIR"/COPYING "$SRC_DIR"/COPYING.LIB "$SRC_DIR"/license.txt "$SRC_DIR"/LICENSE.md
homescoop_notices_begin "The wasm modules in bin/ statically link the following."
homescoop_notice_emscripten
echo "== gmake: staged → $HOMESCOOP_PKG/package"
