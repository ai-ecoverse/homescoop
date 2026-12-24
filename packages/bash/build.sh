#!/usr/bin/env bash
# GNU bash + readline/history over static ncursesw — port of
# slicc-emscripten/build-wasm-bash-readline.sh.
set -euo pipefail
ROOT="${HOMESCOOP_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}"
# shellcheck source=../../scripts/build-common.sh
source "$ROOT/scripts/build-common.sh"
homescoop_load_recipe bash
homescoop_load_recipe bash --source ncurses
source "$ROOT/scripts/emscripten-6-env.sh" bash "$WORK/bash-em"
export HOMESCOOP_LOCAL_TIME=1
SRC_DIR="$WORK/bash-$VERSION"
TARBALL="$WORK/bash-$VERSION.tar.gz"

NC_TB="$WORK/ncurses-$NCURSES_VER.tar.gz"
NC_SRC="$WORK/ncurses-$NCURSES_VER"
HOST_PREFIX="$WORK/ncurses-host"
WASM_PREFIX="$WORK/ncurses-wasm-prefix"

homescoop_fetch "$SRC_URL" "$SRC_SHA" "$TARBALL"
homescoop_fetch "$NCURSES_URL" "$NCURSES_SHA" "$NC_TB"
if [[ -n "${FORCE:-}" ]]; then rm -rf "$SRC_DIR"; fi
homescoop_extract "$TARBALL" "$SRC_DIR"
OFFICIAL=()
while read -r p; do OFFICIAL+=("$p"); done < <(sed -nE 's/^  (bash53-[0-9]{3}):$/\1/p' "$HOMESCOOP_PKG/recipe.yaml")
for p in "${OFFICIAL[@]}"; do
  homescoop_load_recipe bash --source "$p"
  key="$(tr 'a-z-' 'A-Z_' <<<"$p")"
  url="${key}_URL" sha="${key}_SHA"
  homescoop_fetch "${!url}" "${!sha}" "$WORK/$p"
  [[ -f "$SRC_DIR/.homescoop-patched-$p" ]] && continue
  echo "== patch $p"
  patch -d "$SRC_DIR" -p0 -F0 <"$WORK/$p"
  touch "$SRC_DIR/.homescoop-patched-$p"
done
grep -qx "#define PATCHLEVEL ${#OFFICIAL[@]}" "$SRC_DIR/patchlevel.h"
homescoop_apply_patches "$SRC_DIR"

# Cap parallelism: bash's recursive make + emcc can exhaust macOS job pipes
# ("read jobs pipe: Resource temporarily unavailable") at high -j.
JOBS="${HOMESCOOP_JOBS:-4}"
jobs_n() { echo "$JOBS"; }

# --- host tic/infocmp (shared with wasm-less) ---
if [[ ! -x "$HOST_PREFIX/bin/tic" ]]; then
  echo "== bash: native ncurses (tic/infocmp)"
  HOST_SRC="$WORK/ncurses-host-src"
  rm -rf "$HOST_SRC"
  mkdir -p "$HOST_SRC"
  tar xzf "$NC_TB" -C "$HOST_SRC"
  (
    cd "$HOST_SRC/ncurses-$NCURSES_VER"
    env -u ac_cv_host ./configure --prefix="$HOST_PREFIX" \
      --without-shared --without-cxx --without-ada --without-tests \
      --without-manpages --enable-widec
    make -j"$(jobs_n)"
    make install.progs
  )
fi
test -x "$HOST_PREFIX/bin/tic"

# --- wasm ncurses with compiled-in fallbacks (same as less) ---
# Only rebuild ncurses when FORCE_NCURSES=1 or the archive is missing.
homescoop_extract "$NC_TB" "$NC_SRC"
MKF="$NC_SRC/ncurses/tinfo/MKfallback.sh"
if [[ -f "$MKF" ]] && grep -q 's/\\<short\\>/NCURSES_INT2/g' "$MKF"; then
  echo "== bash: patch MKfallback.sh for portable sed"
  perl -i -pe 's#s/\\<short\\>/NCURSES_INT2/g#s/^static short /static NCURSES_INT2 /#' "$MKF"
fi

if [[ ! -f "$WASM_PREFIX/lib/libncursesw.a" || -n "${FORCE_NCURSES:-}" ]]; then
  echo "== bash: emconfigure ncurses (widec, fallbacks)"
  (
    cd "$NC_SRC"
    if [[ -f Makefile ]]; then make distclean >/dev/null 2>&1 || true; fi
    BUILD_TRIPLE="$(cc -dumpmachine 2>/dev/null || echo x86_64-pc-linux-gnu)"
    emconfigure ./configure \
      --with-tic-path="$HOST_PREFIX/bin/tic" \
      --with-infocmp-path="$HOST_PREFIX/bin/infocmp" \
      --host=wasm32-unknown-emscripten --build="$BUILD_TRIPLE" \
      --prefix="$WASM_PREFIX" --with-build-cc=cc \
      --without-shared --without-cxx --without-cxx-binding \
      --without-ada --without-progs --without-tests --without-manpages \
      --without-debug --enable-widec --disable-database --disable-stripping \
      --with-fallbacks=xterm-256color,xterm,vt100,dumb
    homescoop_fix_darwin_ar Makefile
    while IFS= read -r -d '' mf; do
      homescoop_fix_darwin_ar "$mf"
    done < <(find . -name Makefile -print0)
    emmake make -j"$(jobs_n)" libs
    emmake make install.libs install.includes
  )
fi
test -f "$WASM_PREFIX/lib/libncursesw.a"
# bash configure looks for -lncurses / -ltinfo; point them at widec.
ln -sf libncursesw.a "$WASM_PREFIX/lib/libncurses.a"
ln -sf libncursesw.a "$WASM_PREFIX/lib/libtinfo.a"

# netfork = fork + slicc_socket.c (+ select, jobs): /dev/tcp and /dev/udp go
# through the kernel's sockets and resolver (#140/#149), not Emscripten's
# WebSocket SOCKFS ("Host is unreachable"). Whole-archive (link_archive) so
# the socket syscalls win. slicc_getpass.c comes along; bash never calls it.
SLICC_A="$WORK/libslicc-netfork.a"
homescoop_slicc_archive "$SLICC_A" netfork
PRLIMIT_O="$WORK/slicc-prlimit.o"
emcc -O2 -Wall -Wextra -Werror -c "$HOMESCOOP_PKG/slicc_prlimit.c" -o "$PRLIMIT_O"
SIGACTION_O="$WORK/slicc-sigaction.o"
emcc -O2 -Wall -Wextra -Werror -c "$HOMESCOOP_PKG/slicc_sigaction.c" -o "$SIGACTION_O"
REGCOMP_O="$WORK/musl-regcomp.o"
bash "$ROOT/scripts/musl-regcomp.sh" build "$REGCOMP_O"

export HOMESCOOP_EM_CLI_LDFLAGS_EXTRA="-sSTACK_SIZE=1048576 -sFORCE_FILESYSTEM=1 -sINVOKE_RUN=0 -sEXPORTED_RUNTIME_METHODS=FS,ENV,callMain,sliccRunMain,sliccForkChild -lnodefs.js $(homescoop_slicc_fork_js_flags) --js-library $HOMESCOOP_PKG/slicc-prlimit.js"
LINK="$PRLIMIT_O $SIGACTION_O $REGCOMP_O -Wl,--wrap=__syscall_prlimit64 -Wl,--wrap=prlimit -Wl,--wrap=__sigaction -Wl,--wrap=sigaction $(homescoop_slicc_link_archive "$SLICC_A") $(homescoop_em_cli_ldflags)"

export bash_cv_wexitstatus_offset=8 bash_cv_dev_fd=standard bash_cv_dev_stdin=absent \
  bash_cv_signal_vintage=posix bash_cv_getcwd_malloc=yes ac_cv_header_sys_random_h=no \
  ac_cv_func_chown_works=yes ac_cv_func_strcoll_works=yes bash_cv_func_strchrnul_works=yes \
  bash_cv_sys_named_pipes=present bash_cv_unusable_rtsigs=no bash_cv_pgrp_pipe=yes \
  bash_cv_printf_a_format=yes bash_cv_func_sbrk=yes bash_cv_func_sigsetjmp=missing \
  bash_cv_func_snprintf=yes bash_cv_func_vsnprintf=yes

if [[ ! -f "$SRC_DIR/bash" && ! -f "$SRC_DIR/bash.js" || -n "${FORCE:-}" ]]; then
  echo "== bash: emconfigure + emmake (readline + history + curses)"
  (
    cd "$SRC_DIR"
    if [[ -f Makefile ]]; then
      make distclean >/dev/null 2>&1 || true
    fi
    CPPFLAGS="-I$WASM_PREFIX/include -I$WASM_PREFIX/include/ncursesw" \
      LDFLAGS="-L$WASM_PREFIX/lib" \
      emconfigure ./configure --build=x86_64-pc-linux-gnu --host=wasm32-unknown-emscripten --without-bash-malloc \
        --disable-nls --with-curses --enable-readline --enable-history \
        --without-installed-readline \
        CC_FOR_BUILD=cc
    for macro in HAVE_CHOWN HAVE_STRCOLL HAVE_STRCHRNUL HAVE_PRINTF_A_FORMAT HAVE_SBRK PGRP_PIPE HAVE_DEV_FD PROCESS_SUBSTITUTION; do
      grep -q "^#define $macro 1" config.h || { echo "bash: config.h does not define $macro" >&2; exit 1; }
    done
    if grep -E '^#define (UNUSABLE_RT_SIGNALS|NAMED_PIPES_MISSING|HAVE_POSIX_SIGSETJMP)' config.h >&2; then
      echo "bash: config.h defines what this bash must not have" >&2
      exit 1
    fi
    homescoop_fix_darwin_ar Makefile
    rm -f bash bash.wasm shell.o
    if ! grep -q 'extern char \*signal_names' lsignames.h 2>/dev/null; then
      rm -f lsignames.h signames.h mksignames mksignames.o buildsignames.o signames.o trap.o
    fi
    emmake make -j"$(jobs_n)" \
      ADDON_LDFLAGS="$LINK" LDFLAGS_FOR_BUILD= \
      LOCAL_DEFS="-DSHELL -DCROSS_COMPILING" SIGNAMES_O=signames.o
  )
fi
test -f "$SRC_DIR/bash" || test -f "$SRC_DIR/bash.js"
bash "$ROOT/scripts/musl-regcomp.sh" check "$SRC_DIR/bash.wasm"
for check in musl-qsort stack-first; do
  node "$ROOT/scripts/gate.mjs" "$check" -- node "$ROOT/scripts/$check.mjs" "$SRC_DIR/bash.wasm"
done
homescoop_stage_cli "$SRC_DIR" bash
homescoop_stage_license "$SRC_DIR"/COPYING "$SRC_DIR"/LICENSE
homescoop_notices_begin "bash.wasm statically links the following. (readline and history are part of bash, under bash's own GPL-3.0-or-later.)"
homescoop_notice "ncurses $NCURSES_VER (built from the pinned source tarball)" "$NC_SRC"/COPYING -
homescoop_notice_emscripten
# GPL-3.0 §5: name every modification of bash. Generated from the patches the
# build applied (homescoop_apply_patches), so the list cannot drift.
{
  printf '\n## Modifications to GNU bash %s (GPL-3.0-or-later)\n\n' "$VERSION"
  printf 'bash.wasm is GNU bash %s with these patches, applied in this order: the\n' "$VERSION"
  printf 'official ones from GNU, then the ones whose sources are in\n'
  printf 'https://github.com/ai-ecoverse/homescoop/tree/main/packages/bash.\n\n'
  for p in "${OFFICIAL[@]}"; do
    files="$(sed -nE 's/^--- ([^[:space:]]+)[[:space:]].*[0-9]{2}:[0-9]{2}:[0-9]{2}.*/\1/p' "$WORK/$p" | sort -u | paste -sd ',' - | sed 's/,/, /g')"
    printf -- '- `%s` (%s): %s\n' "$p" "https://ftp.gnu.org/gnu/bash/bash-5.3-patches/$p" "$files"
  done
  for p in "$HOMESCOOP_PKG"/*.patch; do
    files="$(grep -E '^\+\+\+ b/' "$p" | sed 's|^+++ b/||; s|[[:space:]].*||' | sort -u | paste -sd ',' - | sed 's/,/, /g')"
    printf -- '- `%s`: %s\n' "$(basename "$p")" "$files"
  done
} >>"$HOMESCOOP_NOTICES"
echo "== bash: staged → $HOMESCOOP_PKG/package (readline)"
