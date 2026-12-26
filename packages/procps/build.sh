#!/usr/bin/env bash
set -euo pipefail
ROOT="${HOMESCOOP_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}"
# shellcheck source=../../scripts/build-common.sh
source "$ROOT/scripts/build-common.sh"
homescoop_load_recipe procps
homescoop_load_recipe procps --source lgpl21
source "$ROOT/scripts/emscripten-6-env.sh" procps "$WORK/procps-em"
export HOMESCOOP_LOCAL_TIME=1

# Dist dir is procps-ng-<ver>/ (recipe name is procps).
TB="$WORK/procps-ng-$VERSION.tar.xz"
SRC="$WORK/procps-ng-$VERSION"

homescoop_fetch "$SRC_URL" "$SRC_SHA" "$TB"
if [[ -n "${FORCE:-}" ]]; then rm -rf "$SRC"; fi
homescoop_extract "$TB" "$SRC"
homescoop_apply_patches "$SRC"

SLICC_A="$WORK/libslicc-cli.a"
homescoop_slicc_archive "$SLICC_A" cli

export HOMESCOOP_EM_CLI_LDFLAGS_EXTRA="-sSTACK_SIZE=1048576 -sFORCE_FILESYSTEM=1 -sINVOKE_RUN=0 -sEXPORTED_RUNTIME_METHODS=FS,callMain"
# slicc_pwd.c answers getpwuid/getpwnam only through --wrap: without it ps
# shows USER as a number (homescoop#207).
CLI_LDFLAGS="$(homescoop_slicc_keep_exports) $(homescoop_slicc_keep_spawn) $(homescoop_slicc_wrap_pwd) $(homescoop_em_cli_ldflags)"
CLI_LIBS="-Wl,--whole-archive ${SLICC_A} -Wl,--no-whole-archive"

# Honest malloc/realloc probes — avoid rpl_malloc/rpl_realloc without gnulib objs.
export ac_cv_func_malloc_0_nonnull=yes
export ac_cv_func_realloc_0_nonnull=yes
export ac_cv_func_getcwd=yes ac_cv_func_sigaction=yes
export ac_cv_func_sigprocmask=yes ac_cv_func_kill=yes

STUB_O="$WORK/procps-wasm-stubs.o"
if [[ ! -f "$STUB_O" || -n "${FORCE:-}" ]]; then
  echo "== procps: emcc wasm-stubs.c"
  emcc -O2 -c "$HOMESCOOP_PKG/wasm-stubs.c" -o "$STUB_O"
fi
REGCOMP_O="$WORK/musl-regcomp.o"
bash "$ROOT/scripts/musl-regcomp.sh" build "$REGCOMP_O"

need_build=0
if [[ ! -f "$SRC/src/ps/pscommand" && ! -f "$SRC/src/ps/pscommand.js" ]] || [[ -n "${FORCE:-}" ]]; then
  need_build=1
fi

if [[ "$need_build" -eq 1 ]]; then
  echo "== procps: emconfigure + emmake"
  (
    cd "$SRC"
    if [[ -f Makefile ]]; then make distclean >/dev/null 2>&1 || true; fi
    env -u LDFLAGS -u CFLAGS -u CPPFLAGS -u LIBS \
      emconfigure ./configure \
        --build=x86_64-pc-linux-gnu --host=wasm32-unknown-emscripten \
        --disable-nls --disable-rpath \
        --disable-shared --enable-static \
        --without-ncurses \
        --without-systemd --without-elogind \
        --disable-w --disable-pidwait \
        --enable-pidof --enable-kill \
        CFLAGS="-O2"
    homescoop_fix_darwin_ar Makefile
    jobs="${HOMESCOOP_JOBS:-$(nproc 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null || echo 4)}"
    # Library only — clear LIBS/LDFLAGS so ambient env / slicc stubs never
    # get absorbed into libproc2.la (libtool rejects non-.lo members on Linux).
    # shellcheck disable=SC2086
    env -u LIBS -u LDFLAGS emmake make -j"$jobs" LIBS= LDFLAGS= library/libproc2.la
    # Final CLIs: slicc + stubs. -o libproc2.la stops make from re-entering
    # the libtool archive rule with LIBS=stubs (which fails on Linux CI).
    # shellcheck disable=SC2086
    emmake make -j"$jobs" \
      -o library/libproc2.la -o library/.libs/libproc2.a \
      LDFLAGS="$CLI_LDFLAGS" \
      LIBS="$CLI_LIBS $STUB_O $REGCOMP_O" \
      src/ps/pscommand src/free src/pgrep src/pkill src/kill src/uptime src/pidof
  )
fi

for c in pgrep pkill; do
  bash "$ROOT/scripts/musl-regcomp.sh" check "$SRC/src/$c.wasm"
done

stage_one() {
  local srcdir="$1" name="$2" destname="${3:-$2}"
  if [[ -f "$srcdir/$name.js" && ! -f "$srcdir/$name" ]]; then
    mv "$srcdir/$name.js" "$srcdir/$name"
  fi
  test -f "$srcdir/$name" || test -f "$srcdir/$name.wasm"
  if [[ "$name" != "$destname" ]]; then
    cp "$srcdir/$name" "$srcdir/$destname"
    [[ -f "$srcdir/$name.wasm" ]] && cp "$srcdir/$name.wasm" "$srcdir/$destname.wasm"
  fi
  homescoop_stage_cli "$srcdir" "$destname"
}

stage_one "$SRC/src/ps" pscommand ps
for c in free pgrep pkill kill uptime pidof; do
  stage_one "$SRC/src" "$c"
done

node "$ROOT/scripts/gate.mjs" musl-qsort -- node "$ROOT/scripts/musl-qsort.mjs" "$HOMESCOOP_PKG/package/bin/kill.wasm" "$HOMESCOOP_PKG/package/bin/pgrep.wasm" "$HOMESCOOP_PKG/package/bin/pkill.wasm"
node "$ROOT/scripts/gate.mjs" stack-first -- node "$ROOT/scripts/stack-first.mjs" "$HOMESCOOP_PKG"/package/bin/*.wasm
homescoop_stage_licenses "$SRC"/COPYING
test -s "$SRC/COPYING.LIB" || { echo "procps-licences: FAIL the source has no COPYING.LIB (homescoop#1878)" >&2; exit 1; }
cp "$SRC/COPYING.LIB" "$HOMESCOOP_PKG/package/COPYING.LIB"
homescoop_fetch "$LGPL21_URL" "$LGPL21_SHA" "$WORK/COPYING.LGPL-2.1"
cp "$WORK/COPYING.LGPL-2.1" "$HOMESCOOP_PKG/package/COPYING.LGPL-2.1"
grep -q '^ *GNU GENERAL PUBLIC LICENSE$' "$HOMESCOOP_PKG/package/LICENSE" \
  && grep -q '^ *Version 2, June 1991$' "$HOMESCOOP_PKG/package/LICENSE" \
  && grep -q '^ *GNU LIBRARY GENERAL PUBLIC LICENSE$' "$HOMESCOOP_PKG/package/COPYING.LIB" \
  && grep -q '^ *Version 2, June 1991$' "$HOMESCOOP_PKG/package/COPYING.LIB" \
  && grep -q '^ *GNU LESSER GENERAL PUBLIC LICENSE$' "$HOMESCOOP_PKG/package/COPYING.LGPL-2.1" \
  && grep -q '^ *Version 2.1, February 1999$' "$HOMESCOOP_PKG/package/COPYING.LGPL-2.1" \
  && grep -q 'GNU Lesser General Public' "$SRC/library/readproc.c" \
  && grep -q 'version 2.1 of the License, or (at your option) any later version' "$SRC/library/readproc.c" \
  || { echo "procps-licences: FAIL LICENSE is not COPYING (GPL-2.0), COPYING.LIB is not the LGPL-2.0 text, COPYING.LGPL-2.1 is not the LGPL-2.1 text, or libproc2 is no longer LGPL-2.1-or-later (homescoop#1878, homescoop#1885)" >&2; exit 1; }
echo "procps-licences: PASS LICENSE (COPYING, GPL-2.0), COPYING.LGPL-2.1 (libproc2, LGPL-2.1) and COPYING.LIB (upstream's LGPL-2.0 text)"
homescoop_notices_begin "The wasm modules in bin/ statically link the following."
homescoop_notice_emscripten
homescoop_notice "homescoop: wasm-stubs.c and the slicc shims (Apache-2.0)" "$ROOT/LICENSE" -
echo "== procps: staged → $HOMESCOOP_PKG/package"
