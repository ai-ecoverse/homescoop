#!/usr/bin/env bash
set -euo pipefail
ROOT="${HOMESCOOP_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}"
# shellcheck source=../../scripts/build-common.sh
source "$ROOT/scripts/build-common.sh"
homescoop_load_recipe jq

TB="$WORK/jq-$VER.tar.gz"
SRC="$WORK/jq-$VER"

homescoop_fetch "$URL" "$SHA" "$TB"
if [[ -n "${FORCE:-}" ]]; then rm -rf "$SRC"; fi
homescoop_extract "$TB" "$SRC"
homescoop_apply_patches "$SRC"

source "$ROOT/scripts/emscripten-6-env.sh" jq "$WORK/jq-em"
export HOMESCOOP_LOCAL_TIME=1

LEVELS=1800
DEPTH_LIMITS=""
for limit in PARSING PRINT CMP PATH EQUAL CONTAINS OBJECT_MERGE; do
  grep -rq "^#ifndef MAX_${limit}_DEPTH$" "$SRC/src" || { echo "jq: jq $VER has no MAX_${limit}_DEPTH to set" >&2; exit 1; }
  DEPTH_LIMITS+=" -DMAX_${limit}_DEPTH=$LEVELS"
done

SLICC_A="$WORK/libslicc-cli.a"
homescoop_slicc_archive "$SLICC_A" cli

export HOMESCOOP_EM_CLI_LDFLAGS_EXTRA="-sSTACK_SIZE=8388608 -sEXECUTABLE=0 -sFORCE_FILESYSTEM=1 -sINVOKE_RUN=0 -sEXPORTED_RUNTIME_METHODS=FS,callMain -lnodefs.js -sINITIAL_MEMORY=${WASM_INITIAL_MEMORY:?recipe.yaml wasm.initial-memory}"
CLI_LDFLAGS="$(homescoop_em_cli_ldflags) $(homescoop_slicc_keep_exports) $SLICC_A"

if [[ ! -f "$SRC/jq" && ! -f "$SRC/jq.js" || -n "${FORCE:-}" ]]; then
  echo "== jq: emconfigure + emmake (builtin oniguruma)"
  (
    cd "$SRC"
    if [[ -f Makefile ]]; then make distclean >/dev/null 2>&1 || true; fi
    # vendor/oniguruma needs its own configure when builtin.
    if [[ -f vendor/oniguruma/configure ]]; then
      :
    elif [[ -f vendor/oniguruma/configure.ac ]]; then
      (cd vendor/oniguruma && autoreconf -fi) || true
    fi
    emconfigure ./configure \
      --build=x86_64-pc-linux-gnu --host=wasm32-unknown-emscripten \
      --with-oniguruma=builtin \
      --disable-shared --enable-static \
      --disable-docs --disable-maintainer-mode \
      CPPFLAGS="$DEPTH_LIMITS"
    homescoop_fix_darwin_ar Makefile
    # Also fix AR in vendor oniguruma if present.
    [[ -f vendor/oniguruma/Makefile ]] && homescoop_fix_darwin_ar vendor/oniguruma/Makefile
    emmake make src/config_opts.inc
    homescoop_scrub_build_paths src/config_opts.inc
    # shellcheck disable=SC2086
    emmake make -j"${HOMESCOOP_JOBS:-$(nproc 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null || echo 4)}" \
      LDFLAGS="$CLI_LDFLAGS"
  )
fi
if [[ -f "$SRC/jq.js" && ! -f "$SRC/jq" ]]; then mv "$SRC/jq.js" "$SRC/jq"; fi
test -f "$SRC/jq.wasm"
node "$ROOT/scripts/gate.mjs" musl-qsort -- node "$ROOT/scripts/musl-qsort.mjs" "$SRC/jq.wasm"
node "$ROOT/scripts/gate.mjs" stack-first -- node "$ROOT/scripts/stack-first.mjs" "$SRC/jq.wasm"
homescoop_stage_cli "$SRC" jq
homescoop_stage_license "$SRC"/COPYING "$SRC"/LICENSE "$SRC"/COPYING.MIT
homescoop_notices_begin "jq.wasm statically links the following. (decNumber and the dtoa code are covered by jq's own LICENSE.)"
homescoop_notice "Oniguruma (vendored in jq $VERSION, --with-oniguruma=builtin)" \
  "$SRC"/vendor/oniguruma/COPYING - "$SRC"/vendor/oniguruma/AUTHORS -
homescoop_notice_emscripten
echo "== jq: staged → $HOMESCOOP_PKG/package"
