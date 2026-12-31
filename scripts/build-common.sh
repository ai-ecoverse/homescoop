#!/usr/bin/env bash
# Shared helpers for host build.sh scripts. Source from packages/*/build.sh.
# Expects HOMESCOOP_ROOT; sets WORK and PREFIX defaults.
set -euo pipefail

: "${HOMESCOOP_ROOT:?HOMESCOOP_ROOT required}"
WORK="${HOMESCOOP_WORK:-${TMPDIR:-/tmp}/homescoop-work}"
PREFIX="${PREFIX:-${TMPDIR:-/tmp}/homescoop-prefix}"
mkdir -p "$WORK" "$PREFIX/lib" "$PREFIX/include"

# Load recipe.yaml into the environment (VERSION, SRC_URL, SRC_SHA, …).
# Optional: homescoop_load_recipe <name> [--source <key>]
homescoop_load_recipe() {
  local name="${1:?homescoop_load_recipe <package>}"
  shift || true
  # shellcheck disable=SC1090
  eval "$(node "$HOMESCOOP_ROOT/scripts/recipe-env.mjs" "$name" "$@")"
  export HOMESCOOP_PKG="$HOMESCOOP_ROOT/packages/$name"
  : "${HOMESCOOP_PKG:?}" "${VERSION:?}"
  # homescoop#1287: wasixcc links the recipe's sized initial heap (wasm.initial-memory).
  if [[ -n "${WASM_INITIAL_MEMORY:-}" && ":${WASIXCC_LINKER_FLAGS:-}:" != *":--initial-memory=$WASM_INITIAL_MEMORY:"* ]]; then
    export WASIXCC_LINKER_FLAGS="${WASIXCC_LINKER_FLAGS:+$WASIXCC_LINKER_FLAGS:}--initial-memory=$WASM_INITIAL_MEMORY"
  fi
  # Primary load must export SRC_URL/SRC_SHA; secondary loads only PREFIX_* vars.
  if [[ "$*" != *"--source"* ]]; then
    : "${SRC_URL:?}" "${SRC_SHA:?}"
    # Dist tarball layout: <name>-<version>/ next to basename(url).
    HOMESCOOP_TARBALL_NAME="${HOMESCOOP_TARBALL_NAME:-$(basename "${SRC_URL%%\?*}")}"
    HOMESCOOP_SRC_DIR_NAME="${HOMESCOOP_SRC_DIR_NAME:-${NAME}-${VERSION}}"
    TARBALL="${TARBALL:-$WORK/$HOMESCOOP_TARBALL_NAME}"
    SRC_DIR="${SRC_DIR:-$WORK/$HOMESCOOP_SRC_DIR_NAME}"
  fi
}

# Print a digest of every file under <dir> (sorted relative path + sha256),
# for build-cache keys that must change when a vendored source changes.
# Usage: homescoop_tree_digest <dir>
homescoop_tree_digest() {
  local dir="${1:?homescoop_tree_digest <dir>}" f
  [[ -d "$dir" ]] || { echo "homescoop_tree_digest: not a directory: $dir" >&2; return 1; }
  (
    cd "$dir"
    find . -type f -print0 | LC_ALL=C sort -z | while IFS= read -r -d '' f; do
      printf '%s %s\n' "$(shasum -a 256 < "$f" | cut -c1-64)" "$f"
    done
  ) | shasum -a 256 | cut -c1-64
}

# Apply every packages/<name>/*.patch once into <srcdir>.
homescoop_apply_patches() {
  local srcdir="${1:?}"
  local dir="${HOMESCOOP_PKG:?}"
  local p marker
  shopt -s nullglob
  for p in "$dir"/*.patch; do
    marker="$srcdir/.homescoop-patched-$(basename "$p")"
    if [[ -f "$marker" ]]; then
      continue
    fi
    echo "== patch $(basename "$p")"
    if ! patch -d "$srcdir" -p1 < "$p"; then
      echo "homescoop_apply_patches: $(basename "$p") does not apply to ${NAME:-?} ${VERSION:-?}" >&2
      echo "This is a patch failure, not a checksum error. Park the bump or refresh the patch." >&2
      return 1
    fi
    touch "$marker"
  done
  shopt -u nullglob
}

# Copy homescoop's shared Rust crates (crates/<name>, see crates/README.md)
# into <srcdir>/homescoop-crates/<name>, with the crates they depend on by
# path, so a package's patch can add them as path dependencies
# (homescoop-crates/wasix-net) and the build sees no host path. Run it
# before homescoop_apply_patches; a crate that changed is copied again.
# homescoop_vendor_crates <srcdir> <crate...>
homescoop_vendor_crates() {
  local srcdir="${1:?homescoop_vendor_crates <srcdir> <crate...>}"
  shift
  local -a queue=("$@")
  local -a done_crates=()
  local name dep seen d
  while ((${#queue[@]})); do
    name="${queue[0]}"
    queue=("${queue[@]:1}")
    seen=0
    for d in "${done_crates[@]+"${done_crates[@]}"}"; do
      [[ "$d" == "$name" ]] && seen=1
    done
    ((seen)) && continue
    if [[ ! -f "$HOMESCOOP_ROOT/crates/$name/Cargo.toml" ]]; then
      echo "homescoop_vendor_crates: no crate crates/$name" >&2
      return 1
    fi
    echo "== vendor crates/$name → homescoop-crates/$name"
    rm -rf "$srcdir/homescoop-crates/$name"
    mkdir -p "$srcdir/homescoop-crates/$name"
    tar -C "$HOMESCOOP_ROOT/crates/$name" --exclude ./target --exclude ./tests -cf - . |
      tar -C "$srcdir/homescoop-crates/$name" -xf -
    # Dependencies are siblings (path = "../<crate>"); dev-dependencies
    # (the crate itself, for tests) are left behind with the tests.
    sed -i.bak '/^\[dev-dependencies\]/,$d' "$srcdir/homescoop-crates/$name/Cargo.toml"
    rm -f "$srcdir/homescoop-crates/$name/Cargo.toml.bak"
    while read -r dep; do
      queue+=("$dep")
    done < <(sed -n 's/.*path = "\.\.\/\([A-Za-z0-9_-]*\)".*/\1/p' "$srcdir/homescoop-crates/$name/Cargo.toml")
    done_crates+=("$name")
  done
}

# Copy the first existing upstream license file into package/LICENSE (+ PREFIX).
# homescoop_stage_license <candidate...>
homescoop_stage_license() {
  local dest="$HOMESCOOP_PKG/package/LICENSE"
  local f
  mkdir -p "$HOMESCOOP_PKG/package"
  for f in "$@"; do
    if [[ -f "$f" ]]; then
      # Same path (e.g. xxd keeps package/LICENSE): do not cp onto self.
      if [[ "$(cd "$(dirname "$f")" && pwd)/$(basename "$f")" == "$(cd "$(dirname "$dest")" && pwd)/$(basename "$dest")" ]]; then
        echo "== license: keeping existing package/LICENSE"
        return 0
      fi
      cp "$f" "$dest"
      echo "== license ← $f"
      return 0
    fi
  done
  if [[ -f "$dest" ]]; then
    echo "== license: keeping existing package/LICENSE"
    return 0
  fi
  echo "homescoop_stage_license: no LICENSE/COPYING found among: $*" >&2
  return 1
}

# package/LICENSE from several upstream files, all required, in order
# (e.g. freetype's LICENSE.TXT + docs/FTL.TXT + docs/GPLv2.TXT). Use it
# when one file does not carry the whole licence; homescoop_stage_license
# takes the first file that exists and keeps package/LICENSE otherwise.
homescoop_stage_licenses() {
  local dest="$HOMESCOOP_PKG/package/LICENSE" f first=1
  mkdir -p "$HOMESCOOP_PKG/package"
  for f in "$@"; do
    test -s "$f" || { echo "homescoop_stage_licenses: missing $f" >&2; return 1; }
  done
  : >"$dest"
  for f in "$@"; do
    if ((first)); then first=0; else printf '\n' >>"$dest"; fi
    if (($# > 1)); then printf '==> %s <==\n\n' "$(basename "$f")" >>"$dest"; fi
    cat "$f" >>"$dest"
    echo "== license ← $f"
  done
}

homescoop_fetch() {
  # homescoop_fetch <url> <sha256> <tarball-path>
  # When <url> fails or sends other bytes, tries the recipe's mirrors for this pin
  # (source.mirrors, exported by recipe-env.mjs as HOMESCOOP_MIRRORS_<sha256>)
  # in order, and keeps a mirror's bytes only when they match <sha256>.
  # An OCI registry URL (ghcr.io/v2/…/blobs/sha256:…) gets an anonymous pull
  # token first (scripts/registry-auth.mjs).
  local url="$1" sha="$2" tarball="$3"
  local rc=0 mrc other=""
  local -a auth=() opts=(
    -fsSL
    --connect-timeout "${HOMESCOOP_FETCH_CONNECT_TIMEOUT:-20}"
    --speed-limit 1 --speed-time "${HOMESCOOP_FETCH_STALL_TIMEOUT:-60}"
    --retry "${HOMESCOOP_FETCH_RETRY:-5}" --retry-all-errors --retry-delay 2
  )
  if [[ ! -f "$tarball" ]]; then
    echo "== fetch $url"
    if [[ "$url" == https://ghcr.io/v2/* ]]; then
      mapfile -t auth < <(node "$HOMESCOOP_ROOT/scripts/registry-auth.mjs" "$url")
    fi
    curl "${opts[@]}" ${auth[@]+"${auth[@]}"} "$url" -o "$tarball" || rc=$?
    local pin mvar mirror got
    pin="$(printf '%s' "$sha" | tr 'A-F' 'a-f')"
    mvar="HOMESCOOP_MIRRORS_$pin"
    if ((!rc)) && [[ "$pin" =~ ^[0-9a-f]{64}$ && -n "${!mvar:-}" ]]; then
      got="$(shasum -a 256 "$tarball" | cut -d' ' -f1)"
      if [[ "$got" != "$pin" ]]; then
        echo "homescoop_fetch: $url has sha256 $got, not the pin $sha; trying the mirrors" >&2
        mv "$tarball" "$tarball.other"
        other=1
      fi
    fi
    if ((rc)) || [[ -n "$other" ]]; then
      rm -f "$tarball"
      if [[ "$sha" =~ ^[0-9a-fA-F]{64}$ && -n "${!mvar:-}" ]]; then
        while IFS= read -r mirror; do
          [[ -n "$mirror" ]] || continue
          echo "== fetch $mirror (mirror)"
          mrc=0
          curl "${opts[@]}" "$mirror" -o "$tarball.part" || mrc=$?
          if ((mrc)); then
            echo "homescoop_fetch: mirror download failed ($mirror, curl exit $mrc)" >&2
            rm -f "$tarball.part"
            continue
          fi
          got="$(shasum -a 256 "$tarball.part" | cut -d' ' -f1)"
          if [[ "$got" == "$pin" ]]; then
            mv "$tarball.part" "$tarball"
            echo "source: ${NAME:-<package>} from mirror $mirror (sha256 match)"
            break
          fi
          echo "homescoop_fetch: mirror $mirror has sha256 $got, not the pin $sha; rejected" >&2
          rm -f "$tarball.part"
        done <<<"${!mvar}"
      fi
      if [[ -n "$other" && ! -f "$tarball" ]]; then mv "$tarball.other" "$tarball"; fi
      rm -f "$tarball.other"
      if [[ ! -f "$tarball" ]]; then
        echo "homescoop_fetch: download failed ($url, curl exit $rc)" >&2
        case "$rc" in
          6 | 7 | 16 | 18 | 28 | 35 | 52 | 55 | 56 | 92)
            echo "The connection failed or stalled, so this is probably the network or the server, not the recipe. Retry later, or list a copy under source.mirrors." >&2
            ;;
          *)
            echo "Check that source.url derives from {{version}} / {{major}}.{{minor}} and that the file exists." >&2
            ;;
        esac
        return 1
      fi
    fi
  fi
  if ! echo "$sha  $tarball" | shasum -a 256 -c -; then
    echo "homescoop_fetch: sha256 mismatch for $tarball" >&2
    echo "URL: $url" >&2
    echo "recipe sha256: $sha" >&2
    echo "Renovate only rewrites version:. Refresh checksums with: node scripts/refresh-recipe-sha.mjs ${NAME:-<package>}" >&2
    return 1
  fi
}

homescoop_extract() {
  # homescoop_extract <tarball> <srcdir> — extract once unless FORCE
  local tarball="$1" srcdir="$2"
  if [[ -d "$srcdir" && -z "${FORCE:-}" ]]; then
    echo "== have source $srcdir"
    return 0
  fi
  rm -rf "$srcdir"
  mkdir -p "$(dirname "$srcdir")"
  case "$tarball" in
    *.tar.xz|*.txz) tar xJf "$tarball" -C "$(dirname "$srcdir")" ;;
    *.tar.bz2|*.tbz2) tar xjf "$tarball" -C "$(dirname "$srcdir")" ;;
    *.zip) unzip -q "$tarball" -d "$(dirname "$srcdir")" ;;
    *) tar xzf "$tarball" -C "$(dirname "$srcdir")" ;;
  esac
}

homescoop_stage_lib() {
  # homescoop_stage_lib <src.a> <dest-name.a>
  local src="$1" name="$2"
  local dest="$HOMESCOOP_PKG/package/lib"
  mkdir -p "$dest" "$PREFIX/lib"
  cp "$src" "$dest/$name"
  cp "$src" "$PREFIX/lib/$name"
}

homescoop_stage_headers() {
  # homescoop_stage_headers <file...> — copy into package/include and PREFIX
  local dest="$HOMESCOOP_PKG/package/include"
  mkdir -p "$dest" "$PREFIX/include"
  local f
  for f in "$@"; do
    cp "$f" "$dest/$(basename "$f")"
    cp "$f" "$PREFIX/include/$(basename "$f")"
  done
}

homescoop_fix_darwin_ar() {
  # macOS configure often sets AR=libtool ARFLAGS=-o, which cannot archive
  # wasm objects (empty .a). Force emar/rcs when that pattern is present.
  local mf="${1:-Makefile}"
  if [[ -f "$mf" ]] && grep -q '^AR=libtool$' "$mf" 2>/dev/null; then
    echo "== patch $mf: AR=libtool → emar"
    perl -i -pe 's/^AR=libtool$/AR=emar/; s/^ARFLAGS=-o$/ARFLAGS=rcs/' "$mf"
  fi
}

homescoop_require_lib_size() {
  local f="$1" min="${2:-10000}"
  local sz
  sz=$(wc -c < "$f" | tr -d ' ')
  if [[ "$sz" -lt "$min" ]]; then
    echo "homescoop: $f too small ($sz bytes; expected >= $min)" >&2
    exit 1
  fi
  echo "$sz"
}

# Link flags for Emscripten CLI tools consumed by slicc's wasm realm
# (plain DedicatedWorker + node-realm run-tool.js). Libraries do not need these.
# Optional extras via HOMESCOOP_EM_CLI_LDFLAGS_EXTRA (e.g. -sSTACK_SIZE=1MB).
# Usage: LDFLAGS="$(homescoop_em_cli_ldflags)" emconfigure ./configure …
homescoop_em_cli_ldflags() {
  local extra="${HOMESCOOP_EM_CLI_LDFLAGS_EXTRA:-}"
  # shellcheck disable=SC2086
  # slicc-writev.js: one FS.write per writev (emscripten 4.0.23 splits per iovec).
  # slicc-env.js: the environment is only what the kernel passes (no web_user).
  local cred tz=""
  cred="$(homescoop_slicc_cred_archive)" || return 1
  if [[ -n "${HOMESCOOP_LOCAL_TIME:-}" ]]; then tz="$(homescoop_slicc_tz_archive)" || return 1; fi
  printf '%s' "-sENVIRONMENT=web,worker,node -sEXIT_RUNTIME=1 -sALLOW_MEMORY_GROWTH=1 -sFORCE_FILESYSTEM=1 --js-library $(homescoop_slicc_dir)/slicc-writev.js --js-library $(homescoop_slicc_dir)/slicc-linkat.js --js-library $(homescoop_slicc_dir)/slicc-uname.js --js-library $(homescoop_slicc_dir)/slicc-env.js -Wl,-u,slicc_cred_euid ${cred}${tz:+ ${tz}}${extra:+ ${extra}}${HOMESCOOP_EMSCRIPTEN_6:+ -sEXECUTABLE=0}"
}

homescoop_slicc_cred_archive() {
  local src key dir out
  src="$(homescoop_slicc_dir)/slicc_cred.c"
  command -v emcc >/dev/null || { echo "homescoop_slicc_cred_archive: no emcc on PATH" >&2; return 1; }
  key="$({ cat "$src"; command -v emcc; printf '%s' "${EM_CACHE:-}"; } | shasum -a 256 | cut -c1-16)"
  dir="$WORK/slicc-cred-$key"
  out="$dir/libslicc_cred.a"
  if [[ ! -s "$out" ]]; then
    mkdir -p "$dir"
    emcc -O2 -c "$src" -o "$dir/slicc_cred.$$.o" >&2 || return 1
    mv "$dir/slicc_cred.$$.o" "$dir/slicc_cred.o"
    rm -f "$dir/libslicc_cred.$$.a"
    emar rcs "$dir/libslicc_cred.$$.a" "$dir/slicc_cred.o" >&2 || return 1
    mv "$dir/libslicc_cred.$$.a" "$out"
    echo "== slicc shim: $out (credentials)" >&2
  fi
  printf '%s' "$out"
}

homescoop_slicc_tz_archive() {
  local src key dir out name
  local -a gap=()
  [[ -n "${HOMESCOOP_EMSCRIPTEN_6:-}" ]] || { echo "homescoop_slicc_tz_archive: HOMESCOOP_LOCAL_TIME needs scripts/emscripten-6-env.sh" >&2; return 1; }
  case "${HOMESCOOP_MKTIME_GAP:-}" in
    "") ;;
    1) gap=(-DSLICC_TZ_GAP) ;;
    2) gap=(-DSLICC_TZ_GAP=2) ;;
    *) echo "homescoop_slicc_tz_archive: HOMESCOOP_MKTIME_GAP is 1 or 2, not $HOMESCOOP_MKTIME_GAP" >&2; return 1 ;;
  esac
  src="$(homescoop_slicc_dir)/em6"
  key="$({ cat "$src"/slicc_tz.c "$src"/slicc_timegm.c; command -v emcc; printf '%s' "${EM_CACHE:-}" ${gap[@]+"${gap[@]}"}; } | shasum -a 256 | cut -c1-16)"
  dir="$WORK/slicc-tz-$key"
  out="$dir/libslicc_tz.a"
  if [[ ! -s "$out" ]]; then
    mkdir -p "$dir"
    for name in slicc_tz slicc_timegm; do
      emcc -O2 ${gap[@]+"${gap[@]}"} -c "$src/$name.c" -o "$dir/$name.$$.o" >&2 || return 1
      mv "$dir/$name.$$.o" "$dir/$name.o"
    done
    rm -f "$dir/libslicc_tz.$$.a"
    emar rcs "$dir/libslicc_tz.$$.a" "$dir/slicc_tz.o" "$dir/slicc_timegm.o" >&2 || return 1
    mv "$dir/libslicc_tz.$$.a" "$out"
    echo "== slicc shim: $out (local time)" >&2
  fi
  printf '%s' "$out"
}

homescoop_slicc_dir() {
  echo "${HOMESCOOP_ROOT}/shims/slicc"
}

# Compile selected slicc shims into an archive for LDFLAGS/LIBS.
# Every profile includes slicc_signals.c + slicc_libc_gaps.c.
# Usage: homescoop_slicc_archive <out.a> gaps|spawn|make|fork|less|cli|net|netfork
homescoop_slicc_archive() {
  local out="$1" profile="${2:-gaps}"
  local dir odir src base
  local -a objs=()
  dir="$(homescoop_slicc_dir)"
  odir="$(dirname "$out")/slicc-objs-${profile}"
  # Always rebuild shims — stale .o can encode the wrong sigaction stride
  # (20 vs 140) when EM_CACHE pointed at an old sysroot.
  rm -rf "$odir"
  mkdir -p "$(dirname "$out")" "$odir"
  # Shim objects must see musl headers with sigset_t 128 bytes (sigaction=140).
  # A leftover EM_CACHE with sigset_t.__bits[2] silently breaks slicc_sig_mask;
  # slicc_signals.c _Static_assert also catches it at compile.
  if [[ -n "${EM_CACHE:-}" && -f "${EM_CACHE}/sysroot/include/bits/alltypes.h" ]]; then
    if grep -q '__bits\[2\]' "${EM_CACHE}/sysroot/include/bits/alltypes.h"; then
      echo "homescoop_slicc_archive: EM_CACHE=$EM_CACHE has sigset_t __bits[2] (stride-20 trap)" >&2
      echo "  Fix: point EM_CACHE at a sysroot with __bits[128/sizeof(long)], or unset it." >&2
      return 1
    fi
  fi
  _homescoop_slicc_compile() {
    src="$1"
    base=$(basename "$src" .c)
    local -a sep=()
    [[ "$base" == slicc_libc_gaps ]] && sep=(-DSLICC_CRED_SEPARATE)
    if [[ "$base" == slicc_pwd && -n "${HOMESCOOP_EMSCRIPTEN_6:-}" ]]; then
      sep=(-D__wrap_getpwuid=getpwuid -D__wrap_getpwnam=getpwnam -D__wrap_getpwent=getpwent)
    fi
    if [[ "$base" == slicc_spawn && -n "${HOMESCOOP_SPAWN_SIGDEF:-}" ]]; then sep+=(-DSLICC_SPAWN_SIGDEF); fi
    if [[ "$base" == slicc_socket && -n "${HOMESCOOP_ABSTRACT_SOCKETS:-}" ]]; then sep+=(-DSLICC_ABSTRACT_SOCKETS); fi
    echo "== slicc shim: emcc -c $(basename "$src")"
    emcc -O2 "${sep[@]}" -c "$src" -o "$odir/$base.o"
    objs+=("$odir/$base.o")
  }
  case "$profile" in
    gaps)
      _homescoop_slicc_compile "$dir/slicc_libc_gaps.c"
      _homescoop_slicc_compile "$dir/slicc_pwd.c"
      _homescoop_slicc_compile "$dir/slicc_signals.c"
      ;;
    spawn)
      _homescoop_slicc_compile "$dir/slicc_spawn.c"
      _homescoop_slicc_compile "$dir/slicc_exec.c"
      _homescoop_slicc_compile "$dir/slicc_popen.c"
      _homescoop_slicc_compile "$dir/slicc_libc_gaps.c"
      _homescoop_slicc_compile "$dir/slicc_pwd.c"
      _homescoop_slicc_compile "$dir/slicc_signals.c"
      ;;
    make)
      # pselect via slicc_select (jobserver / make -jN); Emscripten libc has none.
      # slicc_jobs is harmless here (pgid/sid/tc*pgrp for the jobserver path).
      _homescoop_slicc_compile "$dir/slicc_spawn.c"
      _homescoop_slicc_compile "$dir/slicc_exec.c"
      _homescoop_slicc_compile "$dir/slicc_popen.c"
      _homescoop_slicc_compile "$dir/slicc_main_envp.c"
      _homescoop_slicc_compile "$dir/slicc_libc_gaps.c"
      _homescoop_slicc_compile "$dir/slicc_pwd.c"
      _homescoop_slicc_compile "$dir/slicc_signals.c"
      _homescoop_slicc_compile "$dir/slicc_select.c"
      _homescoop_slicc_compile "$dir/slicc_jobs.c"
      ;;
    fork)
      # bash job control + ASYNCIFY: fork/spawn/exec/jobs, and select/poll so
      # readline's blocking poll goes through the kernel (not Asyncify FS waits).
      _homescoop_slicc_compile "$dir/slicc_spawn.c"
      _homescoop_slicc_compile "$dir/slicc_exec.c"
      _homescoop_slicc_compile "$dir/slicc_popen.c"
      _homescoop_slicc_compile "$dir/slicc_fork.c"
      _homescoop_slicc_compile "$dir/slicc_libc_gaps.c"
      _homescoop_slicc_compile "$dir/slicc_pwd.c"
      _homescoop_slicc_compile "$dir/slicc_signals.c"
      _homescoop_slicc_compile "$dir/slicc_jobs.c"
      _homescoop_slicc_compile "$dir/slicc_select.c"
      _homescoop_slicc_compile "$dir/slicc_umask.c"
      ;;
    mount)
      # mount/umount: mount(2)/umount2(2) via sliccKernel (slicc-kernel#92).
      _homescoop_slicc_compile "$dir/slicc_mount.c"
      _homescoop_slicc_compile "$dir/slicc_libc_gaps.c"
      _homescoop_slicc_compile "$dir/slicc_pwd.c"
      _homescoop_slicc_compile "$dir/slicc_signals.c"
      ;;
    less)
      # TUI pager: signals + gaps + jobs + pselect (no spawn).
      _homescoop_slicc_compile "$dir/slicc_libc_gaps.c"
      _homescoop_slicc_compile "$dir/slicc_pwd.c"
      _homescoop_slicc_compile "$dir/slicc_signals.c"
      _homescoop_slicc_compile "$dir/slicc_jobs.c"
      _homescoop_slicc_compile "$dir/slicc_select.c"
      ;;
    cli)
      # Interactive / pipeline CLIs (sqlite3, tar, …): spawn+exec+select+jobs.
      # No fork/ASYNCIFY — that stays bash-only.
      _homescoop_slicc_compile "$dir/slicc_spawn.c"
      _homescoop_slicc_compile "$dir/slicc_exec.c"
      _homescoop_slicc_compile "$dir/slicc_popen.c"
      _homescoop_slicc_compile "$dir/slicc_libc_gaps.c"
      _homescoop_slicc_compile "$dir/slicc_pwd.c"
      _homescoop_slicc_compile "$dir/slicc_signals.c"
      _homescoop_slicc_compile "$dir/slicc_select.c"
      _homescoop_slicc_compile "$dir/slicc_jobs.c"
      ;;
    clinet)
      # cli + BSD sockets (slicc_socket.c): gawk's /inet special files.
      _homescoop_slicc_compile "$dir/slicc_socket.c"
      _homescoop_slicc_compile "$dir/slicc_spawn.c"
      _homescoop_slicc_compile "$dir/slicc_exec.c"
      _homescoop_slicc_compile "$dir/slicc_popen.c"
      _homescoop_slicc_compile "$dir/slicc_libc_gaps.c"
      _homescoop_slicc_compile "$dir/slicc_pwd.c"
      _homescoop_slicc_compile "$dir/slicc_signals.c"
      _homescoop_slicc_compile "$dir/slicc_select.c"
      _homescoop_slicc_compile "$dir/slicc_jobs.c"
      ;;
    net)
      # curl / git-remote-http: BSD sockets (slicc_socket) + select/poll +
      # spawn/exec for helpers. Link with whole-archive so socket syscalls win.
      _homescoop_slicc_compile "$dir/slicc_socket.c"
      _homescoop_slicc_compile "$dir/slicc_select.c"
      _homescoop_slicc_compile "$dir/slicc_spawn.c"
      _homescoop_slicc_compile "$dir/slicc_exec.c"
      _homescoop_slicc_compile "$dir/slicc_popen.c"
      _homescoop_slicc_compile "$dir/slicc_libc_gaps.c"
      _homescoop_slicc_compile "$dir/slicc_pwd.c"
      _homescoop_slicc_compile "$dir/slicc_signals.c"
      _homescoop_slicc_compile "$dir/slicc_getpass.c"
      ;;
    netfork)
      # git: sockets + fork/ASYNCIFY so clone/remote helpers can fork+exec.
      _homescoop_slicc_compile "$dir/slicc_socket.c"
      _homescoop_slicc_compile "$dir/slicc_select.c"
      _homescoop_slicc_compile "$dir/slicc_spawn.c"
      _homescoop_slicc_compile "$dir/slicc_exec.c"
      _homescoop_slicc_compile "$dir/slicc_popen.c"
      _homescoop_slicc_compile "$dir/slicc_fork.c"
      _homescoop_slicc_compile "$dir/slicc_libc_gaps.c"
      _homescoop_slicc_compile "$dir/slicc_pwd.c"
      _homescoop_slicc_compile "$dir/slicc_signals.c"
      _homescoop_slicc_compile "$dir/slicc_jobs.c"
      _homescoop_slicc_compile "$dir/slicc_getpass.c"
      _homescoop_slicc_compile "$dir/slicc_umask.c"
      ;;
    *)
      echo "homescoop_slicc_archive: unknown profile '$profile' (gaps|spawn|make|fork|mount|less|cli|clinet|net|netfork)" >&2
      return 1
      ;;
  esac
  if [[ -n "${HOMESCOOP_EMSCRIPTEN_6:-}" ]]; then
    local names=" ${objs[*]##*/} " shim
    local -a em6=(slicc_pause)
    if [[ "$names" == *" slicc_select.o "* && "$names" != *" slicc_socket.o "* ]]; then em6+=(slicc_select); fi
    for shim in "${em6[@]}"; do
      echo "== slicc shim: emcc -c em6/$shim.c"
      emcc -O2 -c "$dir/em6/$shim.c" -o "$odir/em6-$shim.o"
      objs+=("$odir/em6-$shim.o")
    done
  fi
  rm -f "$out"
  emar rcs "$out" "${objs[@]}"
  HOMESCOOP_SLICC_SHIMS=1
  echo "== slicc shim: $out ($profile)"
}

# Force signal exports out of the archive (wasm realm calls them from JS).
# For fork/cli/spawn/make profiles, also call homescoop_slicc_keep_spawn
# *before* the .a so wait4/execve are not left as libc ENOSYS stubs.
homescoop_slicc_keep_exports() {
  printf '%s' "-Wl,-u,slicc_raise -Wl,-u,slicc_sig_mask -Wl,-u,slicc_sigpipe -Wl,-u,slicc_cred_euid -Wl,--wrap=raise"
}

# Force spawn/exec/wait4 out of the archive (fork|cli|spawn|make profiles).
# Must appear on the link line *before* the slicc .a. Prefer wrapping the
# archive with homescoop_slicc_link_archive (whole-archive): -u alone is not
# enough for execve — emscripten libstubs.a ships a weak execve stub, and
# archive member extraction can leave that stub as the winner.
homescoop_slicc_keep_spawn() {
  # posix_spawn/popen/system: without -u, wasm-ld --gc-sections drops them from
  # the whole-archive member and emscripten's ENOSYS stubs / _emscripten_system
  # win (gawk pipes, sed e, system()).
  printf '%s' "-Wl,-u,__syscall_wait4 -Wl,-u,execve -Wl,-u,slicc_spawn_capture -Wl,-u,posix_spawn -Wl,-u,posix_spawnp -Wl,-u,popen -Wl,-u,pclose -Wl,-u,system"
}

# LDFLAGS fragment: keep exports + whole-archive around a slicc .a.
# Usage: LDFLAGS="$(homescoop_slicc_link_archive "$SLICC_A") $(homescoop_em_cli_ldflags)"
homescoop_slicc_link_archive() {
  local archive="$1"
  printf '%s' "$(homescoop_slicc_keep_exports) $(homescoop_slicc_keep_spawn) $(homescoop_slicc_wrap_pwd) -Wl,--whole-archive ${archive} -Wl,--no-whole-archive"
}

# slicc_pwd.c: getpwuid/getpwnam/getpwent are strong in Emscripten's libc
# stubs, so the shim defines __wrap_* and the link redirects to them.
homescoop_slicc_wrap_pwd() {
  [[ -z "${HOMESCOOP_EMSCRIPTEN_6:-}" ]] || return 0
  printf '%s' "-Wl,--wrap=getpwuid -Wl,--wrap=getpwnam -Wl,--wrap=getpwent"
}

# Extra link flags for the fork js-library (bash). Pair with profile fork.
homescoop_slicc_fork_js_flags() {
  local dir
  dir="$(homescoop_slicc_dir)"
  printf '%s' "--js-library ${dir}/slicc-fork.js -sASYNCIFY -sASYNCIFY_STACK_SIZE=1048576"
}

# THIRD-PARTY-NOTICES.md for code a CLI links statically (deps from other
# homescoop packages, emscripten's libc/libc++, bundled data). Their npm
# packages do not reliably carry the upstream licence text, so each notice
# names its own files: a pinned URL with its sha256, or a local path ("-").
#   homescoop_notices_begin "qpdf.wasm statically links:"
#   homescoop_notice "zlib 1.3.1" https://…/LICENSE <sha256> [<src> <sha|->…]
#   homescoop_notice_emscripten
homescoop_notices_begin() {
  HOMESCOOP_NOTICES="$HOMESCOOP_PKG/package/THIRD-PARTY-NOTICES.md"
  mkdir -p "$HOMESCOOP_PKG/package" "$WORK/notices"
  printf '# Third-party notices\n\n%s\n' "$1" >"$HOMESCOOP_NOTICES"
}

homescoop_notice() {
  local heading="$1" src sha file
  shift
  printf '\n## %s\n' "$heading" >>"$HOMESCOOP_NOTICES"
  while (($#)); do
    src="$1" sha="${2:?homescoop_notice: <src> needs a sha256 or -}"
    shift 2
    if [[ "$sha" == - ]]; then
      file="$src"
      test -s "$file" || { echo "homescoop_notice: missing $file" >&2; return 1; }
    else
      file="$WORK/notices/$sha-$(basename "$src")"
      homescoop_fetch "$src" "$sha" "$file" >&2
    fi
    printf '\n```text\n%s\n```\n' "$(cat "$file")" >>"$HOMESCOOP_NOTICES"
  done
}

# emscripten's own licence plus the musl and LLVM runtime it links in.
homescoop_notice_emscripten() {
  local em
  em="$(dirname "$(command -v emcc)")"
  homescoop_notice "Emscripten $(emcc -dumpversion | sed "s/-git$//") (runtime and system libraries)" \
    "$em/LICENSE" - \
    "$em/system/lib/libc/musl/COPYRIGHT" - \
    "$em/system/lib/libcxx/LICENSE.TXT" -
  [[ -z "${HOMESCOOP_SLICC_SHIMS:-}" ]] || homescoop_notice_slicc_shims
}

homescoop_notice_slicc_shims() {
  test -n "${HOMESCOOP_NOTICES:-}" || { echo "homescoop_notice_slicc_shims: call homescoop_notices_begin first" >&2; return 1; }
  if grep -q '^## homescoop: .*slicc shims' "$HOMESCOOP_NOTICES"; then
    return 0
  fi
  homescoop_notice "homescoop: ${1:-the slicc shims} (shims/slicc, Apache-2.0)" "$HOMESCOOP_ROOT/LICENSE" -
}

# LLVM's Support library compiles in third-party code whose licences ask
# for their notice in binary copies (homescoop#1046, #1098, #1086): Henry
# Spencer's 4.4BSD regex, BLAKE3 and xxHash. Takes them from the llvm-project
# tree the objects were compiled from (a Rust tree's src/llvm-project too),
# or from a package that ships them in share/licenses/llvm-support
# (@ai-ecoverse/wasi-llvm >= 21.1.8-2), for a program that links its
# libraries. check-package-meta.mjs requires them of any package that
# carries that code.
#   homescoop_notice_llvm_support <llvm-project dir | package dir> [<label>]
homescoop_notice_llvm_support() {
  local label="${2:-LLVM}" regex blake3 xx
  if [[ -d "$1/llvm/lib/Support" ]]; then
    local s="$1/llvm/lib/Support" f
    for f in "$s/COPYRIGHT.regex" "$s/BLAKE3/LICENSE" "$s/xxhash.cpp"; do
      test -s "$f" || { echo "homescoop_notice_llvm_support: missing $f" >&2; return 1; }
    done
    regex="$s/COPYRIGHT.regex" blake3="$s/BLAKE3/LICENSE"
    xx="$WORK/notices/llvm-support-xxhash-LICENSE"
    mkdir -p "$WORK/notices"
    # xxhash.cpp's licence is its opening comment.
    awk 'NR == 1 && !/^\/\*/ { exit 1 } { print } /\*\// { exit }' "$s/xxhash.cpp" >"$xx"
  elif [[ -d "$1/share/licenses/llvm-support" ]]; then
    local d="$1/share/licenses/llvm-support"
    regex="$d/COPYRIGHT.regex" blake3="$d/BLAKE3-LICENSE" xx="$d/xxhash-LICENSE"
  else
    echo "homescoop_notice_llvm_support: $1 is neither an llvm-project tree nor a package with share/licenses/llvm-support" >&2
    return 1
  fi
  test -s "$regex" && test -s "$blake3" && test -s "$xx" || { echo "homescoop_notice_llvm_support: a notice is missing in $1" >&2; return 1; }
  grep -q 'Henry Spencer' "$regex" && grep -q 'BLAKE3\|CC0' "$blake3" && grep -q 'Yann Collet' "$xx" && grep -q 'BSD 2-Clause' "$xx" \
    || { echo "homescoop_notice_llvm_support: unexpected notice text in $1" >&2; return 1; }
  homescoop_notice "$label Support: regex (Henry Spencer, 4.4BSD; llvm/lib/Support/COPYRIGHT.regex)" "$regex" -
  homescoop_notice "$label Support: BLAKE3 (CC0-1.0 OR Apache-2.0; llvm/lib/Support/BLAKE3/LICENSE)" "$blake3" -
  homescoop_notice "$label Support: xxHash (BSD-2-Clause; llvm/lib/Support/xxhash.cpp)" "$xx" -
  LLVM_SUPPORT_NOTICES=("$regex" "$blake3" "$xx")
}

# homescoop#1287: threaded Rust wasm takes scripts/rust-wasm-refresh-alloc.rs
# as its global allocator (V8's stale per-thread memory length after another
# thread's memory.grow). Exports the path the one-line main.rs patch
# include!s; call before cargo build.
homescoop_rust_wasm_refresh_alloc() {
  export HOMESCOOP_WASM_ALLOC_RS="$HOMESCOOP_ROOT/scripts/rust-wasm-refresh-alloc.rs"
  test -s "$HOMESCOOP_WASM_ALLOC_RS"
}

# Notices for a Rust wasm (homescoop#343): every crate it links, then
# Rust's standard library and, for a WASI target, its wasi-libc. Call after
# homescoop_notices_begin. The cargo command and its arguments come from
# HOMESCOOP_CARGO (an array name, default "cargo"); the same extra
# arguments (--offline, --config for vendored sources) follow "--".
#   homescoop_notice_rust <srcdir> <target> <rust-version> [--root <pkg>] [-- <cargo args…>]
homescoop_notice_rust() {
  local src="$1" target="$2" rust="$3"
  shift 3
  local -a treepkg=() extra=()
  if [[ "${1:-}" == --root ]]; then treepkg=(-p "$2"); shift 2; fi
  if [[ "${1:-}" == -- ]]; then shift; extra=("$@"); fi
  local -a cargo=(cargo)
  if [[ -n "${HOMESCOOP_CARGO:-}" ]]; then
    local -n _hc="$HOMESCOOP_CARGO"
    cargo=("${_hc[@]}")
  fi
  local meta="$WORK/rust-notices-metadata.json" tree="$WORK/rust-notices-tree.txt"
  (cd "$src" && "${cargo[@]}" metadata --locked --format-version 1 --filter-platform "$target" "${extra[@]}") >"$meta"
  (cd "$src" && "${cargo[@]}" tree --locked --target "$target" -e normal,no-proc-macro --prefix none "${treepkg[@]}" "${extra[@]}") >"$tree"
  node "$HOMESCOOP_ROOT/scripts/rust-crate-notices.mjs" "$meta" "$tree" >>"$HOMESCOOP_NOTICES"
  node "$HOMESCOOP_ROOT/scripts/check-rust-notices.mjs" "$HOMESCOOP_NOTICES" "$tree" "$src/Cargo.lock"
  local copyright mit apache wasisdk musl
  case "$rust" in
    1.98.1)
      copyright=172020dbfd5b53a226dfde77616190a48dcff519b0bc0e6deb91a8450782c4af
      mit=b71bd43a069ca0641a9ecfe585ca7b3c53b5cc1608f8b68321168698e28b5ea1
      apache=62c7a1e35f56406896d7aa7ca52d0cc0d272ac022b5d2796e7d6905db8a3636a
      wasisdk=wasi-sdk-33
      musl=f9bc4423732350eb0b3f7ed7e91d530298476f8fec0c6c427a1c04ade22655af
      ;;
    1.99.0)
      copyright=172020dbfd5b53a226dfde77616190a48dcff519b0bc0e6deb91a8450782c4af
      mit=b71bd43a069ca0641a9ecfe585ca7b3c53b5cc1608f8b68321168698e28b5ea1
      apache=62c7a1e35f56406896d7aa7ca52d0cc0d272ac022b5d2796e7d6905db8a3636a
      wasisdk=wasi-sdk-33
      musl=f9bc4423732350eb0b3f7ed7e91d530298476f8fec0c6c427a1c04ade22655af
      ;;
    1.99.1)
      copyright=172020dbfd5b53a226dfde77616190a48dcff519b0bc0e6deb91a8450782c4af
      mit=b71bd43a069ca0641a9ecfe585ca7b3c53b5cc1608f8b68321168698e28b5ea1
      apache=62c7a1e35f56406896d7aa7ca52d0cc0d272ac022b5d2796e7d6905db8a3636a
      wasisdk=wasi-sdk-33
      musl=f9bc4423732350eb0b3f7ed7e91d530298476f8fec0c6c427a1c04ade22655af
      ;;
    1.100.0)
      copyright=172020dbfd5b53a226dfde77616190a48dcff519b0bc0e6deb91a8450782c4af
      mit=b71bd43a069ca0641a9ecfe585ca7b3c53b5cc1608f8b68321168698e28b5ea1
      apache=62c7a1e35f56406896d7aa7ca52d0cc0d272ac022b5d2796e7d6905db8a3636a
      wasisdk=wasi-sdk-34
      musl=b870108ec5e7790e9f9919064f1b9421d62d5f9b0e6c230c6adf7ea2da62e97b
      ;;
    1.100.1)
      copyright=172020dbfd5b53a226dfde77616190a48dcff519b0bc0e6deb91a8450782c4af
      mit=b71bd43a069ca0641a9ecfe585ca7b3c53b5cc1608f8b68321168698e28b5ea1
      apache=62c7a1e35f56406896d7aa7ca52d0cc0d272ac022b5d2796e7d6905db8a3636a
      wasisdk=wasi-sdk-34
      musl=b870108ec5e7790e9f9919064f1b9421d62d5f9b0e6c230c6adf7ea2da62e97b
      ;;
    1.101.0)
      copyright=172020dbfd5b53a226dfde77616190a48dcff519b0bc0e6deb91a8450782c4af
      mit=b71bd43a069ca0641a9ecfe585ca7b3c53b5cc1608f8b68321168698e28b5ea1
      apache=62c7a1e35f56406896d7aa7ca52d0cc0d272ac022b5d2796e7d6905db8a3636a
      wasisdk=wasi-sdk-34
      musl=b870108ec5e7790e9f9919064f1b9421d62d5f9b0e6c230c6adf7ea2da62e97b
      ;;
    *)
      echo "homescoop_notice_rust: no pinned licence sha256 for Rust $rust; add it to the table" >&2
      return 1
      ;;
  esac
  homescoop_notice "Rust $rust standard library (MIT OR Apache-2.0)" \
    "https://raw.githubusercontent.com/rust-lang/rust/$rust/COPYRIGHT" "$copyright" \
    "https://raw.githubusercontent.com/rust-lang/rust/$rust/LICENSE-MIT" "$mit" \
    "https://raw.githubusercontent.com/rust-lang/rust/$rust/LICENSE-APACHE" "$apache"
  # wasm32-unknown-unknown links no libc: no wasi-libc notice.
  [[ "$target" != wasm32-unknown-unknown ]] || return 0
  node "$HOMESCOOP_ROOT/scripts/check-rust-wasi-sdk.mjs" "$rust" "$wasisdk"
  local wl=https://raw.githubusercontent.com/WebAssembly/wasi-libc/$wasisdk
  homescoop_notice "wasi-libc ($wasisdk; Rust's self-contained $target libc)" \
    "$wl/LICENSE" 2711a8b5a5cdfef0e639f96c1aca12ae23d7d64a02d0507f1bdf14d2b27bbc3a \
    "$wl/LICENSE-MIT" 23f18e03dc49df91622fe2a76176497404e46ced8a715d9d2b67a7446571cca3 \
    "$wl/libc-top-half/musl/COPYRIGHT" "$musl" \
    "$wl/libc-bottom-half/cloudlibc/LICENSE" c8b789cf5a746611e6300a0cc7750dbf92b61912a709d04e639245f7290656d0
}

# homescoop_wasm_opt <file.wasm> <label> [wasm-opt flags…]
# wasm-opt -Oz --strip-debug in place. Required: no wasm-opt on PATH, or one
# that rejects the module, fails the build instead of shipping the input.
homescoop_wasm_opt() {
  local wasm="$1" label="$2"
  shift 2
  if ! command -v wasm-opt >/dev/null 2>&1; then
    echo "$label: wasm-opt is not on PATH; build through scripts/host-run.sh (its emsdk brings binaryen) or put emsdk's upstream/bin on PATH" >&2
    return 1
  fi
  local before after
  before=$(wc -c <"$wasm" | tr -d ' ')
  echo "== $label: $(wasm-opt --version) -Oz --strip-debug $*"
  if ! wasm-opt -Oz --strip-debug "$@" "$wasm" -o "$wasm.opt"; then
    rm -f "$wasm.opt"
    echo "$label: wasm-opt rejected $wasm" >&2
    return 1
  fi
  mv "$wasm.opt" "$wasm"
  after=$(wc -c <"$wasm" | tr -d ' ')
  echo "== $label: wasm-opt $before -> $after bytes"
}

# Stage an Emscripten CLI binary pair into package/bin and PREFIX/bin.
# Prefer bare <name> (slicc.commands glue path) over <name>.js when both exist.
homescoop_stage_cli() {
  local srcdir="$1" name="$2"
  local dest="$HOMESCOOP_PKG/package/bin"
  mkdir -p "$dest" "$PREFIX/bin"
  # Drop stale glue from prior builds so npm pack does not ship both forms.
  rm -f "$dest/$name" "$dest/$name.js" "$dest/$name.wasm"
  if [[ -f "$srcdir/$name" ]]; then
    cp "$srcdir/$name" "$dest/$name"
    cp "$srcdir/$name" "$PREFIX/bin/$name"
  elif [[ -f "$srcdir/$name.js" ]]; then
    cp "$srcdir/$name.js" "$dest/$name"
    cp "$srcdir/$name.js" "$PREFIX/bin/$name"
  fi
  if [[ -f "$srcdir/$name.wasm" ]]; then
    cp "$srcdir/$name.wasm" "$dest/$name.wasm"
    cp "$srcdir/$name.wasm" "$PREFIX/bin/$name.wasm"
  fi
}

# Write a relocatable .pc into package/lib/pkgconfig and PREFIX.
# Uses ${pcfiledir} so consumers can stage the package tree anywhere.
homescoop_scrub_build_paths() {
  local f
  for f in "$@"; do
    [[ -f "$f" ]] || { echo "homescoop_scrub_build_paths: no $f" >&2; return 1; }
    HS_EMSDK="${EMSDK:+$EMSDK/install}" HS_PREFIX="${PREFIX:-}" HS_WORK="${WORK:-}" HS_ROOT="${HOMESCOOP_ROOT:-}" perl -pi -e '
      BEGIN { @m = grep { $_->[0] ne "" } ([$ENV{HS_EMSDK}, "/emsdk"], [$ENV{HS_PREFIX}, "/prefix"], [$ENV{HS_WORK}, "/build"], [$ENV{HS_ROOT}, "/src"]) }
      for my $x (@m) { my $q = quotemeta($x->[0]); s/$q/$x->[1]/g }' "$f"
    local leak
    for leak in "${EMSDK:-}" "${PREFIX:-}" "${WORK:-}" "${HOMESCOOP_ROOT:-}"; do
      [[ -n "$leak" ]] || continue
      if grep -qF "$leak" "$f"; then echo "homescoop_scrub_build_paths: $f still names $leak" >&2; return 1; fi
    done
  done
}

# homescoop_write_pc <pc-name> <version> <libs> [requires] [extra-cflags]
#   libs e.g. "-ljpeg" or "-lpng16 -lz"
homescoop_write_pc() {
  local name="$1" version="$2" libs="$3" requires="${4:-}" extra_cflags="${5:-}"
  local dest_pkg="$HOMESCOOP_PKG/package/lib/pkgconfig"
  local dest_pfx="$PREFIX/lib/pkgconfig"
  mkdir -p "$dest_pkg" "$dest_pfx"
  local body
  body=$(cat <<EOF
prefix=\${pcfiledir}/../..
exec_prefix=\${prefix}
libdir=\${prefix}/lib
includedir=\${prefix}/include

Name: ${name}
Description: ${name} (homescoop wasm / emscripten)
Version: ${version}
Requires: ${requires}
Cflags: -I\${includedir}${extra_cflags:+ }${extra_cflags}
Libs: -L\${libdir} ${libs}
EOF
)
  printf '%s\n' "$body" >"$dest_pkg/${name}.pc"
  printf '%s\n' "$body" >"$dest_pfx/${name}.pc"
}

# Write missing .pc files into PREFIX for staged static libs (npm deps often
# ship lib/*.a + include/ without pkgconfig/). Used by ImageMagick configure.
# Version: is the dep's upstream version, which host-run.sh records per
# archive in lib/pkgconfig/.homescoop-archive-versions; configure checks such
# as libwebp >= 0.4.1 and freetype2 >= 2.8.0 compare against it.
homescoop_ensure_prefix_pcs() {
  local pfx="${PREFIX:?}"
  local pcdir="$pfx/lib/pkgconfig"
  mkdir -p "$pcdir"

  # args: <pc-name> <archive-basename> <Libs flags> [Requires]
  _ensure_one() {
    local pc="$1" archive="$2" libs="$3" requires="${4:-}"
    local dest="$pcdir/${pc}.pc"
    if [[ -f "$dest" ]] && ! grep -q '(homescoop wasm / emscripten, synthesized)' "$dest"; then
      return 0
    fi
    if [[ ! -f "$pfx/lib/${archive}" ]]; then
      return 0
    fi
    local version
    version="$(awk -v a="$archive" '$1 == a { v = $2 } END { print v }' "$pcdir/.homescoop-archive-versions" 2>/dev/null)"
    if [[ -z "$version" ]]; then
      echo "homescoop: ensure-pc: no recorded version for $archive (not staged by host-run.sh); writing Version: 0" >&2
      version=0
    fi
    cat >"$dest" <<EOF
prefix=${pfx}
exec_prefix=\${prefix}
libdir=\${prefix}/lib
includedir=\${prefix}/include

Name: ${pc}
Description: ${pc} (homescoop wasm / emscripten, synthesized)
Version: ${version}
Requires: ${requires}
Cflags: -I\${includedir}
Libs: -L\${libdir} ${libs}
EOF
    echo "== ensure-pc: $dest ($version)"
  }

  _ensure_one zlib libz.a "-lz"
  _ensure_one libjpeg libjpeg.a "-ljpeg"
  _ensure_one libpng libpng16.a "-lpng16" "zlib"
  # unversioned alias some consumers probe
  if [[ -f "$pfx/lib/libpng.a" && ! -f "$pcdir/libpng.pc" ]]; then
    _ensure_one libpng libpng.a "-lpng" "zlib"
  fi
  _ensure_one lcms2 liblcms2.a "-llcms2"
  _ensure_one libtiff-4 libtiff.a "-ltiff" "zlib libjpeg"
  _ensure_one libsharpyuv libsharpyuv.a "-lsharpyuv"
  if [[ -f "$pfx/lib/libsharpyuv.a" ]]; then
    _ensure_one libwebp libwebp.a "-lwebp" "libsharpyuv"
  else
    _ensure_one libwebp libwebp.a "-lwebp"
  fi
  _ensure_one libwebpmux libwebpmux.a "-lwebpmux" "libwebp"
  _ensure_one libwebpdemux libwebpdemux.a "-lwebpdemux" "libwebp"
  _ensure_one libopenjp2 libopenjp2.a "-lopenjp2"
  _ensure_one freetype2 libfreetype.a "-lfreetype"
  _ensure_one libxml-2.0 libxml2.a "-lxml2"
}

# Ship .pyc next to .py (unchecked-hash) so WASIX imports skip recompile.
# Host CPython must share wasix-python's magic (3.14.x). Last build step.
# Usage: homescoop_compile_pyc <dir> [<dir>…]
#   dirs = trees that contain .py (e.g. package/lib/python3.14/site-packages)
# co_filename must not depend on the build directory (#568): a dir under
# .../<pkg>/package/<rel> compiles with ddir /node_modules/@ai-ecoverse/<pkg>/<rel>
# (the path it is imported from in slicc). Other dirs need HOMESCOOP_PYC_DDIR,
# which names one dir's runtime path, so it takes a single <dir>.
homescoop_compile_pyc() {
  local HOST_PY="${WASIX_PYTHON_HOST_PY:-}"
  local root stale=0 py dir base pyc cand abs ddir pkgdir rel
  if [[ -z "$HOST_PY" ]]; then
    if command -v python3.14 >/dev/null 2>&1; then
      HOST_PY=$(command -v python3.14)
    else
      HOST_PY=$(command -v python3)
    fi
  fi
  if [[ $# -lt 1 ]]; then
    echo "homescoop_compile_pyc: need at least one directory" >&2
    return 1
  fi
  # One override can only name one tree's runtime path.
  if [[ -n "${HOMESCOOP_PYC_DDIR:-}" && $# -gt 1 ]]; then
    echo "homescoop_compile_pyc: HOMESCOOP_PYC_DDIR applies to one directory; got $#" >&2
    return 1
  fi
  for root in "$@"; do
    if [[ ! -d "$root" ]]; then
      echo "homescoop_compile_pyc: not a directory: $root" >&2
      return 1
    fi
    abs=$(cd "$root" && pwd -P)
    if [[ -n "${HOMESCOOP_PYC_DDIR:-}" ]]; then
      ddir=$HOMESCOOP_PYC_DDIR
    elif [[ "$abs" == */package/* ]]; then
      pkgdir=${abs%/package/*}
      pkgdir=${pkgdir##*/}
      rel=${abs##*/package/}
      ddir="/node_modules/@ai-ecoverse/$pkgdir/$rel"
    else
      echo "homescoop_compile_pyc: $root is not under <pkg>/package/; set HOMESCOOP_PYC_DDIR" >&2
      return 1
    fi
    echo "== compileall (unchecked-hash, ddir $ddir): $root"
    find "$root" -type d -name '__pycache__' -prune -exec rm -rf {} +
    "$HOST_PY" -m compileall -q -j0 --invalidation-mode unchecked-hash -d "$ddir" "$root"
  done
  for root in "$@"; do
    while IFS= read -r -d '' py; do
      dir=$(dirname "$py")
      base=$(basename "$py" .py)
      pyc=""
      for cand in "$dir/__pycache__/${base}".cpython-*.pyc; do
        if [[ -f "$cand" ]]; then pyc=$cand; break; fi
      done
      if [[ -z "$pyc" || "$py" -nt "$pyc" ]]; then
        echo "homescoop: stale/missing pyc for $py" >&2
        stale=1
      fi
    done < <(find "$root" -name '*.py' -print0)
  done
  if [[ "$stale" -ne 0 ]]; then
    return 1
  fi
}

# Assert a package directory / npm tarball contains no symlinks or hardlinks.
# npm/pacote and ipk skip symlinks; hardlinks also break on extract.
# Usage: homescoop_assert_no_package_links <package-dir>
#        homescoop_assert_tarball_no_links <file.tgz>
homescoop_assert_no_package_links() {
  local dir="${1:?homescoop_assert_no_package_links <package-dir>}"
  local bad
  bad=$(find "$dir" \( -type l -o \( -type f ! -links 1 \) \) 2>/dev/null | head -50 || true)
  if [[ -n "$bad" ]]; then
    echo "homescoop: PRESTAGE fail — package has symlinks/hardlinks:" >&2
    echo "$bad" >&2
    return 1
  fi
  echo "  PRESTAGE: no symlinks/hardlinks in $dir"
}

homescoop_assert_tarball_no_links() {
  local tgz="${1:?homescoop_assert_tarball_no_links <tgz>}"
  local hits
  hits=$(tar tvzf "$tgz" | grep -E '^[lh]' || true)
  if [[ -n "$hits" ]]; then
    echo "homescoop: PRESTAGE fail — tarball has symlinks/hardlinks:" >&2
    echo "$hits" >&2
    return 1
  fi
  echo "  PRESTAGE: tarball has no symlinks/hardlinks ($(basename "$tgz"))"
}

# npm pack a package dir, assert no links in the .tgz, print path on stdout.
# Usage: tgz=$(homescoop_npm_pack_no_links <package-dir> [outdir])
homescoop_npm_pack_no_links() {
  local pkg="${1:?}"
  local outdir="${2:-$(pwd)}"
  local tgz
  (
    cd "$pkg"
    npm pack --pack-destination "$outdir" >/dev/null
  )
  tgz=$(ls -t "$outdir"/*.tgz 2>/dev/null | head -1)
  [[ -f "$tgz" ]] || { echo "homescoop: npm pack produced no tgz" >&2; return 1; }
  homescoop_assert_tarball_no_links "$tgz" >&2
  printf '%s\n' "$tgz"
}
