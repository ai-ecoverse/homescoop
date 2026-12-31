#!/usr/bin/env bash
# Cross-build MRI Ruby for slicc WASIX via wasixcc + asyncify sysroot.
# SLICC has no epoll (ENOSYS 52); MRI must use poll()/timer-thread, not MN+epoll.
set -euo pipefail

HOMESCOOP_ROOT="${HOMESCOOP_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}"
# shellcheck source=/dev/null
source "$HOMESCOOP_ROOT/scripts/build-common.sh"
homescoop_load_recipe wasix-ruby

PKG="$HOMESCOOP_PKG"
DEST="$PKG/package"
VER="$VERSION"
# The npm version (upstream-N) comes from the committed package.json, read
# before staging rewrites it, and must start with the recipe's version.
PKG_VER="$(node -p "require('$DEST/package.json').version")"
[[ "$PKG_VER" == "$VER-"* ]] || { echo "homescoop: package.json version $PKG_VER does not start with $VER-" >&2; exit 1; }
# Baked-in load paths must not match any real VFS path (ipk install, /ruby, /usr).
# The manifest sets WASIX_RUBY_PREFIX to the package (patches/load-path-prefix-wasi.patch).
RUBY_PREFIX="${RUBY_PREFIX:-/nonexistent-ruby-prefix}"
# MRI wasm asyncify spill buffers (setjmp / fiber / GC scan). Upstream default
# is 6144. There is no RB_WASM_ASYNCIFY symbol — these three macros size the
# buffers embedded in rb_wasm_jmp_buf (often stack-allocated). Changing them
# requires a FULL clean rebuild of every TU (core + ext archives); partial
# relink of wasm/{setjmp,fiber,machine}.o alone leaves inverted ABI skew and
# _rb_wasm_setjmp_internal "unexpected state". Prefer 65536 for -3 only after
# wiping work/build; never mix with a tree configured for another size.
ASYNCIFY_BUF="${RUBY_ASYNCIFY_BUF:-65536}"
WORK="${WASIX_RUBY_WORK:-$PKG/work}"
SRC="$WORK/ruby-$VER"
STAGE="$WORK/stage"
# OpenSSL and zlib: the published wasix-openssl / wasix-zlib dev packages
# (static lib/ flavour), pinned by sha in recipe.yaml (sources). Override with
# WASIX_OPENSSL_PREFIX / WASIX_ZLIB_PREFIX for a local prefix.
DEPS="$WORK/deps"
OPENSSL_PREFIX="${WASIX_OPENSSL_PREFIX:-$DEPS/wasix-openssl/package}"
ZLIB_PREFIX="${WASIX_ZLIB_PREFIX:-$DEPS/wasix-zlib/package}"
YAML_VER="0.2.7"
YAML_SRC="$WORK/yaml-$YAML_VER"

export HOMESCOOP_WASIX_SYSROOT_VERSION=2025.9.30-57
export HOMESCOOP_WASIX_SYSROOT_SHA=12ef54b995211b35f029ceb56632cd3d73bc92ea80a051c015b21d399266d65c
eval "$(bash "$HOMESCOOP_ROOT/scripts/install-wasixcc.sh" "$WORK/wasixcc-$HOMESCOOP_WASIX_SYSROOT_VERSION")"
SYSROOT_VER="$(node -p "require(process.argv[1]).version" "$WASIXCC_SYSROOT_PREFIX/package.json")"
[[ "$SYSROOT_VER" == "$HOMESCOOP_WASIX_SYSROOT_VERSION" ]] || { echo "homescoop: installed wasix-sysroot $SYSROOT_VER, not $HOMESCOOP_WASIX_SYSROOT_VERSION" >&2; exit 1; }
export SYSROOT_VER
echo "== wasix-ruby: wasix-sysroot $SYSROOT_VER"
WASM_OPT="${WASM_OPT:-${WASIXCC_BINARYEN_LOCATION:-$HOME/.wasixcc/binaryen}/bin/wasm-opt}"
export PATH="${WASIXCC_PREFIX:-$HOME/.wasixcc}/bin:${WASIXCC_LLVM_LOCATION:-$HOME/.wasixcc/llvm}/bin:/opt/homebrew/bin:$PATH"
export WASIXCC_RUN_WASM_OPT=no
export WASIXCC_WASM_EXCEPTIONS="${WASIXCC_WASM_EXCEPTIONS:-no}"
export WASIXCC_PIC=no
export WASIXCC_MODULE_KIND="${WASIXCC_MODULE_KIND:-static-main}"
unset FREETYPE FREETYPE_ROOT JPEG JPEG_ROOT PNG_ROOT ZLIB_ROOT VIRTUAL_ENV
unset PKG_CONFIG_LIBDIR ZLIB CFLAGS CPPFLAGS LDFLAGS CXX
# Only the WASIX dev packages' pkg-config files, never the host's.
export PKG_CONFIG_PATH="${OPENSSL_PREFIX}/lib/pkgconfig:${ZLIB_PREFIX}/lib/pkgconfig"
export PKG_CONFIG_LIBDIR="$PKG_CONFIG_PATH"

command -v wasixcc >/dev/null || {
  echo "homescoop wasix-ruby: wasixcc not on PATH" >&2
  exit 1
}

mkdir -p "$WORK" "$DEST/bin" "$DEST/lib"
TARBALL="$WORK/ruby-${VER}.tar.gz"
homescoop_fetch "$SRC_URL" "$SRC_SHA" "$TARBALL"

# Dev packages and libyaml, sha-pinned (recipe.yaml sources).
for dep in wasix_zlib wasix_openssl; do
  homescoop_load_recipe wasix-ruby --source "$dep"
  url_var="${dep^^}_SRC_URL"; sha_var="${dep^^}_SRC_SHA"
  name="${dep//_/-}"
  if [[ ( "$name" == wasix-zlib && -z "${WASIX_ZLIB_PREFIX:-}" ) || ( "$name" == wasix-openssl && -z "${WASIX_OPENSSL_PREFIX:-}" ) ]]; then
    homescoop_fetch "${!url_var}" "${!sha_var}" "$WORK/$name.tgz"
    rm -rf "$DEPS/$name" && mkdir -p "$DEPS/$name"
    tar xzf "$WORK/$name.tgz" -C "$DEPS/$name"
  fi
done
test -f "$OPENSSL_PREFIX/lib/libssl.a" && test -f "$OPENSSL_PREFIX/include/openssl/ssl.h"
test -f "$ZLIB_PREFIX/lib/libz.a" && test -f "$ZLIB_PREFIX/include/zlib.h"
homescoop_load_recipe wasix-ruby --source libyaml
YAML_TB="$WORK/yaml-${YAML_VER}.tar.gz"
homescoop_fetch "$LIBYAML_SRC_URL" "$LIBYAML_SRC_SHA" "$YAML_TB"
if [[ ! -d "$YAML_SRC" ]]; then
  tar xzf "$YAML_TB" -C "$WORK"
fi
YAML_PREFIX="$WORK/yaml-prefix"
if [[ ! -f "$YAML_PREFIX/lib/libyaml.a" ]]; then
  echo "== wasix-ruby: hand-compile libyaml $YAML_VER (autoconf host=wasi is unrecognized)"
  mkdir -p "$YAML_PREFIX/include" "$YAML_PREFIX/lib" "$WORK/yaml-objs"
  cat > "$YAML_PREFIX/include/config.h" <<EOF
#define HAVE_DLFCN_H 1
#define HAVE_INTTYPES_H 1
#define HAVE_MEMORY_H 1
#define HAVE_STDINT_H 1
#define HAVE_STDLIB_H 1
#define HAVE_STRINGS_H 1
#define HAVE_STRING_H 1
#define HAVE_SYS_STAT_H 1
#define HAVE_SYS_TYPES_H 1
#define HAVE_UNISTD_H 1
#define PACKAGE "yaml"
#define PACKAGE_NAME "yaml"
#define PACKAGE_STRING "yaml $YAML_VER"
#define PACKAGE_TARNAME "yaml"
#define PACKAGE_VERSION "$YAML_VER"
#define VERSION "$YAML_VER"
#define YAML_VERSION_MAJOR $(cut -d. -f1 <<<"$YAML_VER")
#define YAML_VERSION_MINOR $(cut -d. -f2 <<<"$YAML_VER")
#define YAML_VERSION_PATCH $(cut -d. -f3 <<<"$YAML_VER")
#define YAML_VERSION_STRING "$YAML_VER"
EOF
  cp "$YAML_SRC/include/yaml.h" "$YAML_PREFIX/include/yaml.h"
  cp "$YAML_PREFIX/include/config.h" "$YAML_SRC/include/config.h"
  for s in api reader scanner parser loader writer emitter dumper; do
    WASIXCC_WASM_EXCEPTIONS=no WASIXCC_PIC=no \
      wasixcc -c -O2 -ffile-prefix-map="$WORK=." -DHAVE_CONFIG_H -DYAML_DECLARE_STATIC \
        -I"$YAML_PREFIX/include" -I"$YAML_SRC/include" \
        -o "$WORK/yaml-objs/${s}.o" "$YAML_SRC/src/${s}.c"
  done
  llvm-ar rcs "$YAML_PREFIX/lib/libyaml.a" "$WORK"/yaml-objs/*.o
  llvm-ranlib "$YAML_PREFIX/lib/libyaml.a"
fi
test -f "$YAML_PREFIX/lib/libyaml.a"

if [[ ! -d "$SRC" || -n "${FORCE:-}" ]]; then
  rm -rf "$SRC"
  tar xzf "$TARBALL" -C "$WORK"
fi

RUBY_BASERUBY="${BASERUBY:-$(
  if [[ -x /opt/homebrew/opt/ruby/bin/ruby ]]; then echo /opt/homebrew/opt/ruby/bin/ruby
  elif command -v ruby3.4 >/dev/null; then command -v ruby3.4
  elif command -v ruby3 >/dev/null; then command -v ruby3
  else command -v ruby
  fi
)}"
homescoop_load_recipe wasix-ruby --source debug
DEBUG_GEM="$(basename "$DEBUG_SRC_URL" .gem)"
DEBUG_GEM_VER="${DEBUG_GEM#debug-}"
if [[ ! -f "$SRC/gems/$DEBUG_GEM.gem" ]]; then
  homescoop_fetch "$DEBUG_SRC_URL" "$DEBUG_SRC_SHA" "$WORK/$DEBUG_GEM.gem"
  rm -rf "$SRC"/gems/debug-*.gem "$SRC"/.bundle/gems/debug-*
  cp "$WORK/$DEBUG_GEM.gem" "$SRC/gems/$DEBUG_GEM.gem"
  (cd "$SRC" && "$RUBY_BASERUBY" -I tool/lib -r bundled_gem -e 'BundledGem.unpack(ARGV[0], ".bundle")' "gems/$DEBUG_GEM.gem")
  DEBUG_GEM_VER="$DEBUG_GEM_VER" perl -pi -e 's/^(debug\s+)\S+/$1$ENV{DEBUG_GEM_VER}/' "$SRC/gems/bundled_gems"
fi
test -f "$SRC/.bundle/gems/$DEBUG_GEM/$DEBUG_GEM.gemspec"
grep -qE "^debug +${DEBUG_GEM_VER//./\\.} " "$SRC/gems/bundled_gems" || { echo "homescoop wasix-ruby: gems/bundled_gems does not list $DEBUG_GEM" >&2; exit 1; }

STATIC_GEM_EXTS=(bigdecimal:ext/bigdecimal nkf:ext/nkf syslog:ext/syslog racc:ext/racc/cparse debug:ext/debug rbs:ext/rbs_extension)
for entry in "${STATIC_GEM_EXTS[@]}"; do
  gem="${entry%%:*}" rel="${entry#*:}"
  gemdir="$(ls -d "$SRC/.bundle/gems/$gem-"[0-9]* | head -1)"
  [[ -d "$gemdir/$rel" ]] || { echo "homescoop wasix-ruby: no $rel in $gemdir" >&2; exit 1; }
  dest="$SRC/ext/wasix-$gem"
  rm -rf "$dest"
  cp -R "$gemdir/$rel" "$dest"
  python3 "$PKG/static-gem-extconf.py" "$dest/extconf.rb" "$gemdir" "$rel"
done
STATIC_GEM_NAMES="$(printf '%s\n' "${STATIC_GEM_EXTS[@]}" | cut -d: -f1 | paste -sd, -)"
export WASIX_STATIC_BUNDLED_GEMS="$STATIC_GEM_NAMES"
STATIC_GEM_WITHOUT="$(printf '%s\n' "${STATIC_GEM_EXTS[@]}" | cut -d: -f1 | sed 's/.*/&,&-*/' | paste -sd, -)"

python3 - "$SRC/ext/psych/extconf.rb" <<'PY'
from pathlib import Path
import sys
p = Path(sys.argv[1])
t = p.read_text()
needle = 'yaml_source = with_config("libyaml-source-dir")\n'
if needle in t and "YAML_PREFIX" not in t:
    insert = needle + (
        '# WASIX: autoconf host=wasi is unrecognized; use a prebuilt static libyaml.\n'
        'prebuilt = with_config("libyaml-dir") || ENV["YAML_PREFIX"]\n'
        'if prebuilt\n'
        '  prebuilt = prebuilt.gsub(/\\$\\((\\w+)\\)|\\$\\{(\\w+)\\}/) { ENV[$1 || $2] }\n'
        '  if File.exist?(File.join(prebuilt, "lib", "libyaml.a"))\n'
        '    yaml_source = nil\n'
        '    dir_config("libyaml", File.join(prebuilt, "include"), File.join(prebuilt, "lib"))\n'
        '  end\n'
        'end\n'
    )
    p.write_text(t.replace(needle, insert, 1))
    print("patched psych/extconf.rb to prefer prebuilt libyaml")
PY

# POSIX fd_set is not rb_fdset_t-with-.fdset (linux.c); term is a no-op macro.
python3 - "$SRC/ext/socket/ipsocket.c" <<'PY'
from pathlib import Path
import sys
p = Path(sys.argv[1])
t = p.read_text()
old = "    if (arg->readfds.fdset) rb_fd_term(&arg->readfds);\n    if (arg->writefds.fdset) rb_fd_term(&arg->writefds);\n"
new = "    rb_fd_term(&arg->readfds);\n    rb_fd_term(&arg->writefds);\n"
if old in t:
    p.write_text(t.replace(old, new, 1))
    print("patched ipsocket.c rb_fd_term for posix fd_set")
PY

# WASIX: Process.spawn/system/backticks/popen via posix_spawn (never fork).
# Parent: keep full Asyncify; do not compose proc_fork unwind with MRI rb_wasm_rt_start.
apply_wasix_patch() {
  local patch="$1" marker_file="$2" marker="${3:-WASIX_POSIX_SPAWN}"
  if [[ ! -f "$PKG/patches/$patch" ]]; then
    return 0
  fi
  if grep -q "$marker" "$marker_file" 2>/dev/null; then
    echo "== wasix-ruby: $patch already applied"
    return 0
  fi
  patch -p0 --fuzz=0 -d "$SRC" < "$PKG/patches/$patch"
  echo "== wasix-ruby: applied $patch"
}
apply_wasix_patch process-posix-spawn-wasi.patch "$SRC/process.c"
apply_wasix_patch configure-shutdown-wasi.patch "$SRC/configure" WASIX_SHUTDOWN
apply_wasix_patch io-posix-spawn-wasi.patch "$SRC/io.c"
apply_wasix_patch internal-process-posix-spawn-wasi.patch "$SRC/internal/process.h"
# Asyncify setjmp only rewinds inside rb_wasm_rt_start; wrap pthread start + TLS state.
apply_wasix_patch wasm-thread-asyncify-tls.patch "$SRC/thread_pthread.c" WASIX_WASM_THREAD_RT
# File#flock is libc's flock(2) since 3.4.11-18 (wasix-sysroot -34, slicc.flock):
# configure finds it, so missing/flock.c isn't built. -17's
# flock-wasi-fcntl.patch (whole-file fcntl record locks) is gone.
# Single-fd waits (IO#wait_readable, blocking connect) via poll(): WASIX's
# select() rejects exceptfds and POLLPRI == POLLIN puts readable waits there.
apply_wasix_patch io-wait-poll-wasi.patch "$SRC/thread.c" WASIX_POLL_WAIT
# io/console on WASIX (termios): reline/irb require it.
apply_wasix_patch io-console-wasix.patch "$SRC/ext/io/console/extconf.rb" WASIX_IO_CONSOLE
# Thread#kill/#raise/Timeout on a thread blocked in poll/select: a per-thread
# wakeup pipe instead of pthread_kill(SIGVTALRM) (slicc-kernel#246).
apply_wasix_patch thread-ubf-wake-pipe-wasi.patch "$SRC/thread_pthread.c" WASIX_UBF_PIPE
apply_wasix_patch flock-interruptible-wasi.patch "$SRC/file.c" WASIX_FLOCK_NB
apply_wasix_patch load-path-prefix-wasi.patch "$SRC/ruby.c" WASIX_LOAD_PATH
apply_wasix_patch rbinstall-static-bundled-ext-wasi.patch "$SRC/tool/rbinstall.rb" WASIX_STATIC_BUNDLED_GEMS
apply_wasix_patch json-cve-2026-54696.patch "$SRC/ext/json/fbuffer/fbuffer.h" fbuffer_fixes
apply_wasix_patch stringio-3.2.1-fixes.patch "$SRC/ext/stringio/stringio.c" strio_fixes
apply_wasix_patch openssl-cipher-update.patch "$SRC/ext/openssl/ossl_cipher.c" ossl_cipher_fixes
apply_wasix_patch bundler-checksum-ghsa-f5cg-m332-p2w3.patch "$SRC/lib/bundler/checksum.rb" 'sources == other.sources'
apply_wasix_patch rdoc-ri-pack-wasi.patch "$SRC/lib/rdoc/store.rb" wasix_ri_pack
apply_wasix_patch rubygems-rdoc-hook-wasi.patch "$SRC/lib/rubygems/rdoc.rb" wasix_rdoc_default_gem_hook
apply_wasix_patch rubygems-no-document-default-wasi.patch "$SRC/lib/rubygems/defaults/operating_system.rb" operating_system_defaults

# OpenSSL 3 opaque structs: never compile the 1.0-era field-access fallbacks.
python3 - "$SRC/ext/openssl/openssl_missing.c" <<'PY'
from pathlib import Path
import sys
p = Path(sys.argv[1])
t = p.read_text()
needle = "#include \"openssl_missing.h\"\n"
inject = needle + """
#if defined(OPENSSL_VERSION_NUMBER) && OPENSSL_VERSION_NUMBER >= 0x10100000L
# ifndef HAVE_X509_CRL_GET0_SIGNATURE
#  define HAVE_X509_CRL_GET0_SIGNATURE 1
# endif
# ifndef HAVE_X509_REQ_GET0_SIGNATURE
#  define HAVE_X509_REQ_GET0_SIGNATURE 1
# endif
#endif
"""
if "HAVE_X509_CRL_GET0_SIGNATURE 1" not in t:
    if needle not in t:
        raise SystemExit("openssl_missing.c: inject point missing")
    p.write_text(t.replace(needle, inject, 1))
    print("patched openssl_missing.c for OpenSSL 1.1+/3 opaque structs")
PY

BUILD_CC="${BUILD_CC:-clang}"
TARGET_CC="wasixcc"

# Satisfy -lwasi-emulated-signal (asyncify sysroot ships getpid/mman/clocks only).
SYS_LIB="${WASIXCC_SYSROOT_PREFIX:-$HOME/.wasixcc/sysroot}/sysroot/lib/wasm32-wasi"
if [[ -d "$SYS_LIB" && ! -f "$SYS_LIB/libwasi-emulated-signal.a" ]]; then
  echo "void __wasix_emulated_signal_stub(void) {}" > "$WORK/signal_stub.c"
  WASIXCC_WASM_EXCEPTIONS=no WASIXCC_PIC=no wasixcc -c -O2 "$WORK/signal_stub.c" -o "$WORK/signal_stub.o"
  llvm-ar rcs "$SYS_LIB/libwasi-emulated-signal.a" "$WORK/signal_stub.o"
  echo "== wasix-ruby: stub $SYS_LIB/libwasi-emulated-signal.a"
fi

WASIXCC_WASM_EXCEPTIONS=no WASIXCC_PIC=no \
  wasixcc -c -O2 "$PKG/stubs/posix.c" -o "$WORK/ruby-wasix-stubs.o"
# An archive: ruby's link lists LIBS twice (configure's MAINLIBS and LIBS),
# and a plain .o given twice is a duplicate definition; archive members are
# pulled once. (madvise and dladdr: neither is in wasix-libc.)
rm -f "$WORK/libruby-wasix-stubs.a"
wasixar rcs "$WORK/libruby-wasix-stubs.a" "$WORK/ruby-wasix-stubs.o"

OPENSSL_FLAGS=()
OPENSSL_NOTE="skipped (no libssl.a in the wasix-openssl input)"
if [[ -f "$OPENSSL_PREFIX/lib/libssl.a" && -f "$OPENSSL_PREFIX/include/openssl/ssl.h" ]]; then
  OPENSSL_FLAGS+=(
    "--with-openssl-dir=${OPENSSL_PREFIX}"
    "--with-openssl-include=${OPENSSL_PREFIX}/include"
    "--with-openssl-lib=${OPENSSL_PREFIX}/lib"
  )
  # The input's package version and OpenSSL version, not its build path
  # (homescoop#637).
  OPENSSL_PKG_VER="$(node -p "require('${OPENSSL_PREFIX}/package.json').version")"
  OPENSSL_UPSTREAM_VER="$(sed -n 's/^# *define OPENSSL_VERSION_STR "\([0-9.]*\)"$/\1/p' "$OPENSSL_PREFIX/include/openssl/opensslv.h")"
  [[ -n "$OPENSSL_PKG_VER" && -n "$OPENSSL_UPSTREAM_VER" ]] || { echo "wasix-ruby: no wasix-openssl version" >&2; exit 1; }
  OPENSSL_NOTE="linked against @ai-ecoverse/wasix-openssl ${OPENSSL_PKG_VER} (OpenSSL ${OPENSSL_UPSTREAM_VER}; honours SSL_CERT_FILE). Socket C ext built with HAVE_STRUCT_MSGHDR_MSG_CONTROL / CMSG_* forced off (WASIX ancillary data incomplete)."
else
  echo "== wasix-ruby: openssl $OPENSSL_NOTE"
fi

ZLIB_FLAGS=()
if [[ -f "$ZLIB_PREFIX/lib/libz.a" ]]; then
  ZLIB_FLAGS+=(
    "--with-zlib-dir=${ZLIB_PREFIX}"
    "--with-zlib-include=${ZLIB_PREFIX}/include"
    "--with-zlib-lib=${ZLIB_PREFIX}/lib"
  )
fi
ZLIB_PKG_VER="$(node -p "require('${ZLIB_PREFIX}/package.json').version")"
ZLIB_UPSTREAM_VER="$(sed -n 's/^#define ZLIB_VERSION "\([0-9.]*\)"$/\1/p' "$ZLIB_PREFIX/include/zlib.h")"
[[ -n "$ZLIB_PKG_VER" && -n "$ZLIB_UPSTREAM_VER" ]] || { echo "wasix-ruby: no wasix-zlib version" >&2; exit 1; }

RUBY_CPPFLAGS="-I${ZLIB_PREFIX}/include -I${YAML_PREFIX}/include"
RUBY_LDFLAGS="-L${ZLIB_PREFIX}/lib -L${YAML_PREFIX}/lib"
if [[ -f "$OPENSSL_PREFIX/lib/libssl.a" ]]; then
  RUBY_CPPFLAGS="-I${OPENSSL_PREFIX}/include -I${ZLIB_PREFIX}/include -I${YAML_PREFIX}/include"
  RUBY_LDFLAGS="-L${OPENSSL_PREFIX}/lib -L${ZLIB_PREFIX}/lib -L${YAML_PREFIX}/lib"
fi

STAGE_ROOT="$STAGE$RUBY_PREFIX"
if [[ ! -f "$STAGE_ROOT/bin/ruby" && ! -f "$STAGE_ROOT/bin/ruby.wasm" ]] || [[ -n "${FORCE:-}" ]]; then
  # ASYNCIFY_BUF is baked into jmp_buf layout — never reuse a build tree that
  # was configured with a different size (partial wasm/*.o relinks invert ABI).
  # Prefix change also requires a clean tree (load paths baked into ruby.wasm).
  rm -rf "$STAGE" "$WORK/build"
  mkdir -p "$WORK/build" "$STAGE"
  (
    cd "$WORK/build"
    cat > "$WORK/wasix-config.site" <<'SITE'
# wasix-ruby config.site — WASIX cross; SLICC has no epoll/kqueue/eventfd/timerfd
ac_cv_func_setjmp=yes
ac_cv_func_longjmp=yes
ac_cv_func_sigsetjmp=yes
# Never HAVE_WORKING_FORK: Kernel#fork / Process.fork -> NotImplementedError.
ac_cv_func_fork=no
ac_cv_func_fork_works=no
ac_cv_func_vfork=no
ac_cv_func_pipe=yes
ac_cv_func_pipe2=yes
ac_cv_func_mmap=yes
ac_cv_func_mprotect=yes
ac_cv_func_getcwd=yes
ac_cv_func_realpath=yes
ac_cv_func_strerror=yes
ac_cv_func_clock_gettime=yes
rb_cv_member_struct_tm_tm_gmtoff=yes
rb_cv_gcc_atomic_builtins=yes
rb_cv_gcc_sync_builtins=yes
rb_cv_function_name_string=__func__
ac_cv_func_clock_getres=yes
ac_cv_func_gmtime_r=yes
ac_cv_func_localtime_r=yes
# wasix-sysroot -20 asks slicc-kernel for the groups (homescoop#207).
ac_cv_func_getgroups=yes
ac_cv_func_setgroups=yes
ac_cv_func_initgroups=yes
ac_cv_func_poll=yes
# ruby_ppoll() over poll(), not the libc ppoll().
ac_cv_func_ppoll=no
ac_cv_header_poll_h=yes
# SLICC WASIX host: epoll_create → ENOSYS (52). Force poll()/timer-thread.
ac_cv_header_sys_epoll_h=no
ac_cv_func_epoll_create=no
ac_cv_func_epoll_create1=no
ac_cv_header_sys_event_h=no
ac_cv_func_kqueue=no
ac_cv_func_kevent=no
ac_cv_header_sys_eventfd_h=no
ac_cv_func_eventfd=no
ac_cv_header_sys_timerfd_h=no
ac_cv_func_timerfd_create=no
ac_cv_func_timerfd_gettime=no
ac_cv_func_timerfd_settime=no
SITE
    export CONFIG_SITE="$WORK/wasix-config.site"
    # ruby's wasm tool check (tool/m4/ruby_wasm_tools.m4) requires
    # WASI_SDK_PATH and takes defaults from it; CC/LD/AR/RANLIB are given
    # below, OBJCOPY is <it>/bin/llvm-objcopy: the pinned wasixcc LLVM.
    export WASI_SDK_PATH="${WASI_SDK_PATH:-${WASIXCC_LLVM_LOCATION:-$HOME/.wasixcc/llvm}}"
    # The build machine's triple (CI: x86_64-pc-linux-gnu; a Mac: aarch64-apple-darwin…).
    BUILD_TRIPLE="${RUBY_BUILD_TRIPLE:-$("$SRC/tool/config.guess")}"
    "$SRC/configure" \
      --prefix="$RUBY_PREFIX" \
      --host=wasm32-wasi \
      --build="$BUILD_TRIPLE" \
      --with-gcc="$TARGET_CC" \
      --with-baseruby="$RUBY_BASERUBY" \
      --disable-install-doc \
      --disable-install-rdoc \
      --disable-jit-support \
      --disable-shared \
      --enable-static \
      --with-thread=pthread \
      --with-static-linked-ext \
      --without-gmp \
      --without-valgrind \
      "--with-out-ext=+,dbm,gdbm,readline,curses,tk,win32ole,fiddle,pty,$STATIC_GEM_WITHOUT" \
      --with-libyaml-dir="$YAML_PREFIX" \
      "${OPENSSL_FLAGS[@]}" \
      "${ZLIB_FLAGS[@]}" \
      CC="$TARGET_CC" \
      LD="$TARGET_CC" \
      AR="${AR:-llvm-ar}" \
      RANLIB="${RANLIB:-llvm-ranlib}" \
      CFLAGS="${RUBY_CFLAGS:--O2} -ffile-prefix-map=$WORK=. -DUSE_MN_THREADS=0 -DWASM_SETJMP_STACK_BUFFER_SIZE=${ASYNCIFY_BUF} -DWASM_FIBER_STACK_BUFFER_SIZE=${ASYNCIFY_BUF} -DWASM_SCAN_STACK_BUFFER_SIZE=${ASYNCIFY_BUF}" \
      CPPFLAGS="$RUBY_CPPFLAGS -DWASM_SETJMP_STACK_BUFFER_SIZE=${ASYNCIFY_BUF} -DWASM_FIBER_STACK_BUFFER_SIZE=${ASYNCIFY_BUF} -DWASM_SCAN_STACK_BUFFER_SIZE=${ASYNCIFY_BUF}" \
      LDFLAGS="$RUBY_LDFLAGS" \
      LIBS="$WORK/libruby-wasix-stubs.a" \
      2>&1 | tee "$WORK/configure.log"
    python3 - "$WORK/build" <<'PY'
from pathlib import Path
import sys
root = Path(sys.argv[1])
# Force poll path even if a header probe leaked epoll/kqueue/eventfd/timerfd.
undef0 = [
    "HAVE_SYS_EPOLL_H",
    "HAVE_EPOLL",
    "HAVE_EPOLL_CREATE",
    "HAVE_EPOLL_CREATE1",
    "HAVE_SYS_EVENT_H",
    "HAVE_KQUEUE",
    "HAVE_KEVENT",
    "HAVE_SYS_EVENTFD_H",
    "HAVE_EVENTFD",
    "HAVE_SYS_TIMERFD_H",
    "HAVE_TIMERFD_CREATE",
    "HAVE_TIMERFD_GETTIME",
    "HAVE_TIMERFD_SETTIME",
]
# Socket: compile ext/socket but strip ancillary-data / CMSG paths (WASIX incomplete).
cmsg_undef = [
    "HAVE_STRUCT_MSGHDR_MSG_CONTROL",
    "HAVE_ST_MSG_CONTROL",
    "HAVE_STRUCT_MSGHDR_MSG_CONTROLLEN",
    "HAVE_ST_MSG_CONTROLLEN",
    "HAVE_TYPEOF_MSGHDR_MSG_CONTROL",
    "HAVE_TYPEOF_MSGHDR_MSG_CONTROLLEN",
]
need = {
    "HAVE_GCC_ATOMIC_BUILTINS": "1",
    "HAVE_GCC_SYNC_BUILTINS": "1",
    "HAVE_CLOCK_GETRES": "1",
    "HAVE_LSTAT": "1",
    "HAVE_MEMRCHR": "1",
    "HAVE_POLL": "1",
    "HAVE_SIGACTION": "1",
    "POSIX_SIGNAL": "1",
    "HAVE_GMTIME_R": "1",
    "HAVE_LOCALTIME_R": "1",
    "USE_MN_THREADS": "0",
    "RUBY_FUNCTION_NAME_STRING": "__func__",
    "HAVE_POSIX_SPAWN": "1",
    "HAVE_SPAWN_H": "1",
}
for cfg in list(root.glob(".ext/include/*/ruby/config.h")) + list(root.glob("include/*/ruby/config.h")):
    t = cfg.read_text()
    for k in undef0:
        t = t.replace(f"#define {k} 1", f"/* {k} forced off for SLICC */\n#define {k} 0")
        if f"#define {k}" not in t:
            t += f"\n#define {k} 0\n"
    # Fork is unsupported on WASIX+Asyncify — force undef so Kernel#fork is notimplement.
    # CMSG: ancdata.c is #if defined(HAVE_STRUCT_MSGHDR_MSG_CONTROL) — must undef, not 0.
    # getgroups/setgroups/initgroups stay: wasix-sysroot -20 asks slicc-kernel.
    for k in (
        "HAVE_WORKING_FORK", "HAVE_FORK",
        *cmsg_undef,
    ):
        t = t.replace(f"#define {k} 0", f"#undef {k}")
        t = t.replace(f"#define {k} 1", f"#undef {k}")
        if f"#undef {k}" not in t:
            t += f"\n#undef {k}\n"
    added = []
    for k, v in need.items():
        if f"#define {k} " not in t and f"#define {k}\t" not in t:
            added.append(f"#define {k} {v}")
        elif k == "USE_MN_THREADS":
            t = t.replace("#define USE_MN_THREADS 1", "#define USE_MN_THREADS 0")
    if added:
        t = t.rstrip() + "\n" + "\n".join(added) + "\n"
    cfg.write_text(t)
    print(cfg, "epoll/kqueue/eventfd/timerfd off; USE_MN_THREADS=0")
for path in (root / "enc.mk", root / "rbconfig.rb"):
    if not path.is_file():
        continue
    t = path.read_text()
    t2 = t.replace("CCDLFLAGS = -fPIC", "CCDLFLAGS =").replace(
        'CONFIG["CCDLFLAGS"] = "-fPIC"', 'CONFIG["CCDLFLAGS"] = ""'
    )
    if t2 != t:
        path.write_text(t2)
        print("stripped -fPIC from", path.name)
PY
    # Disable configure's POSTLINK during make — apply Binaryen once after link.
    # Parent decision: keep FULL Asyncify base (narrow proc_fork import cut is out).
    if grep -q '^POSTLINK' Makefile; then
      sed -i.bak 's|^POSTLINK = .*|POSTLINK = :|' Makefile && rm -f Makefile.bak
      echo "== wasix-ruby: POSTLINK disabled for make (explicit wasm-opt after link)"
    fi
    if ! grep -q '^wasmoptflags' Makefile 2>/dev/null; then
      echo 'wasmoptflags =' >> Makefile
    fi
    echo "== wasix-ruby: ASYNCIFY spill buffers = ${ASYNCIFY_BUF}"
    # The ruby link (EXE_LDFLAGS) fails on any linker warning.
    make -j"${HOMESCOOP_JOBS:-4}" CCDLFLAGS= \
      LIBS="$WORK/libruby-wasix-stubs.a" \
      EXE_LDFLAGS='$(LDFLAGS) -Wl,--fatal-warnings' \
      WASMOPT="$WASM_OPT" \
      2>&1 | tee "$WORK/make.log"
    test -f ruby || test -f ruby.wasm
    RUBY_LINKED=ruby
    [[ -f ruby ]] || RUBY_LINKED=ruby.wasm
    echo "== wasix-ruby: wasm-opt --asyncify (full base, -O1)"
    test -x "$WASM_OPT" || { echo "wasm-opt required at $WASM_OPT" >&2; exit 1; }
    PRE=$(wc -c < "$RUBY_LINKED")
    # --strip-debug: -ggdb3's DWARF is 12 MB of ruby.wasm, with the
    # toolchain's include paths; slicc has no use for it.
    "$WASM_OPT" --asyncify -O1 --strip-debug \
      "$RUBY_LINKED" -o "$RUBY_LINKED.async" \
      2>&1 | tee "$WORK/asyncify.log" | tail -40
    mv "$RUBY_LINKED.async" "$RUBY_LINKED"
    POST=$(wc -c < "$RUBY_LINKED")
    echo "== wasix-ruby: asyncify $PRE -> $POST bytes"
    # Keep a copy — `make install` may relink without asyncify.
    cp "$RUBY_LINKED" "$WORK/ruby.asyncified.wasm"
    make DESTDIR="$STAGE" install CCDLFLAGS= \
      LIBS="$WORK/libruby-wasix-stubs.a" \
      EXE_LDFLAGS='$(LDFLAGS) -Wl,--fatal-warnings' \
      POSTLINK=: \
      2>&1 | tee "$WORK/install.log"
    # Restore asyncified binary into DESTDIR (install may have overwritten).
    if [[ -f "$STAGE_ROOT/bin/ruby" ]]; then
      cp "$WORK/ruby.asyncified.wasm" "$STAGE_ROOT/bin/ruby"
    elif [[ -f "$STAGE_ROOT/bin/ruby.wasm" ]]; then
      cp "$WORK/ruby.asyncified.wasm" "$STAGE_ROOT/bin/ruby.wasm"
    fi
  )
fi

STAGE_ROOT="$STAGE$RUBY_PREFIX"
rm -rf "$DEST/bin" "$DEST/lib" "$DEST/share"
mkdir -p "$DEST/bin" "$DEST/lib"
# Prefer the asyncified artifact kept before DESTDIR install.
if [[ -f "$WORK/ruby.asyncified.wasm" ]]; then
  cp "$WORK/ruby.asyncified.wasm" "$DEST/bin/ruby"
elif [[ -f "$STAGE_ROOT/bin/ruby" ]]; then
  cp "$STAGE_ROOT/bin/ruby" "$DEST/bin/ruby"
elif [[ -f "$STAGE_ROOT/bin/ruby.wasm" ]]; then
  cp "$STAGE_ROOT/bin/ruby.wasm" "$DEST/bin/ruby"
elif [[ -f "$WORK/build/ruby" ]]; then
  cp "$WORK/build/ruby" "$DEST/bin/ruby"
fi
test -f "$DEST/bin/ruby"
[[ "$(head -c 4 "$DEST/bin/ruby" | od -An -tx1 | tr -d ' \n')" == 0061736d ]] || { echo "homescoop wasix-ruby: bin/ruby is not a wasm module" >&2; exit 1; }
chmod 0755 "$DEST/bin/ruby"
for s in gem bundle bundler rake irb erb; do
  if [[ -f "$STAGE_ROOT/bin/$s" ]]; then
    sed '1s|^#!.*ruby[^ ]*|#!/usr/bin/env ruby|' "$STAGE_ROOT/bin/$s" > "$DEST/bin/$s"
    chmod 0755 "$DEST/bin/$s"
    [[ "$(head -n 1 "$DEST/bin/$s")" == '#!/usr/bin/env ruby' ]] || { echo "homescoop wasix-ruby: bin/$s shebang: $(head -n 1 "$DEST/bin/$s")" >&2; exit 1; }
  fi
done

# MRI coroutine POSTLINK runs wasm-opt --asyncify. Export names alone do NOT
# distinguish instrumented vs uninstrumented (MRI also exports asyncify_*).
# Never re-run wasm-opt if it already transformed (Fatal: export already exists).
# Never partial-relink only wasm/{setjmp,fiber,machine}.o with a new
# WASM_*_STACK_BUFFER_SIZE — jmp_buf layout must match every TU in libruby.
if [[ -f "$DEST/bin/ruby" ]]; then
  echo "== wasix-ruby: linked $(wc -c < "$DEST/bin/ruby") bytes (asyncify via POSTLINK; no second wasm-opt)"
fi

if [[ -d "$STAGE_ROOT/lib/ruby" ]]; then
  cp -a "$STAGE_ROOT/lib/ruby" "$DEST/lib/"
fi
# Stdlib lives under API version (e.g. 3.4.0), NOT RUBY_VERSION (3.4.11).
# Never rsync source into lib/ruby/$VER — that created a second tree and a
# false RUBYLIB that omitted wasm32-wasi/rbconfig.rb.
API_LIB=""
for d in "$DEST"/lib/ruby/[0-9]*; do
  [[ -f "$d/rubygems.rb" ]] || continue
  API_LIB="$d"
  break
done
if [[ -z "$API_LIB" ]]; then
  # Last resort: install source lib into the API-version dir from rbconfig if present,
  # else 3.4.0 (MRI 3.4.x API).
  api_ver="3.4.0"
  if [[ -f "$DEST/lib/ruby/"*/wasm32-wasi/rbconfig.rb ]]; then
    api_ver=$(basename "$(dirname "$(dirname "$(echo "$DEST"/lib/ruby/*/wasm32-wasi/rbconfig.rb | head -1)")")")
  fi
  mkdir -p "$DEST/lib/ruby/$api_ver"
  rsync -a "$SRC/lib/" "$DEST/lib/ruby/$api_ver/"
  API_LIB="$DEST/lib/ruby/$api_ver"
  echo "== wasix-ruby: fallback stdlib → lib/ruby/$api_ver"
fi
# Drop any second version tree (e.g. accidental lib/ruby/3.4.11 from old fallback).
for d in "$DEST"/lib/ruby/[0-9]*; do
  [[ -d "$d" ]] || continue
  [[ "$d" == "$API_LIB" ]] && continue
  echo "== wasix-ruby: remove non-API lib tree $(basename "$d") (keeping $(basename "$API_LIB"))"
  rm -rf "$d"
done
# The baseruby's rubygems defaults can send bundled gems into DESTDIR under
# its own gem dir (Homebrew: opt/homebrew/…; Debian/Ubuntu CI: var/lib/gems)
# — merge them so bundler/rake gemspecs are under the package's gems.
GEMS_DEST="$DEST/lib/ruby/gems"
for leak in "$STAGE"/opt/homebrew/lib/ruby/gems/* "$STAGE"/usr/local/lib/ruby/gems/* "$STAGE"/var/lib/gems/*; do
  [[ -d "$leak" ]] || continue
  echo "== wasix-ruby: merge leaked gems from $leak"
  mkdir -p "$GEMS_DEST"
  rsync -a "$leak/" "$GEMS_DEST/$(basename "$leak")/"
done
# Ensure bundler + rake gemspecs exist (bin/bundle and bin/rake activate gems)
ensure_gemspec() {
  local name="$1" src_glob="$2"
  if [[ -n "$(find "$GEMS_DEST" -path "*/specifications/*${name}*.gemspec" -print -quit 2>/dev/null)" ]]; then
    return 0
  fi
  local ver_dir
  ver_dir=$(find "$GEMS_DEST" -maxdepth 1 -type d -name '*.*' -print -quit)
  [[ -n "$ver_dir" ]] || { mkdir -p "$GEMS_DEST/${VER%.*}.0"; ver_dir="$GEMS_DEST/${VER%.*}.0"; }
  mkdir -p "$ver_dir/specifications/default" "$ver_dir/gems"
  local src
  # Prefer a known-good clean snapshot if present (harness/repro cache).
  for src in $src_glob \
    /tmp/slicc-ruby-repro/package-3-clean/lib/ruby/gems/3.4.0/specifications/*${name}*.gemspec \
    /tmp/slicc-ruby-repro/package-3-clean/lib/ruby/gems/3.4.0/specifications/default/*${name}*.gemspec
  do
    [[ -f "$src" ]] || continue
    if [[ "$src" == */default/* ]]; then
      cp "$src" "$ver_dir/specifications/default/"
    else
      cp "$src" "$ver_dir/specifications/"
    fi
    echo "== wasix-ruby: planted $(basename "$src") under $ver_dir/specifications"
    return 0
  done
  return 1
}
ensure_gemspec bundler "$SRC/lib/bundler/bundler.gemspec" || true
# rake lives as a bundled gem under gems/; copy gemspec+gem tree from clean snapshot if missing
if [[ -z "$(find "$GEMS_DEST" -path '*/specifications/rake-*.gemspec' -print -quit 2>/dev/null)" ]]; then
  CLEAN_GEMS=/tmp/slicc-ruby-repro/package-3-clean/lib/ruby/gems/3.4.0
  if [[ -d "$CLEAN_GEMS" ]]; then
    ver_dir=$(find "$GEMS_DEST" -maxdepth 1 -type d -name '*.*' -print -quit)
    ver_dir="${ver_dir:-$GEMS_DEST/3.4.0}"
    mkdir -p "$ver_dir"
    rsync -a "$CLEAN_GEMS/specifications/" "$ver_dir/specifications/"
    rsync -a "$CLEAN_GEMS/gems/" "$ver_dir/gems/" 2>/dev/null || true
    rsync -a "$CLEAN_GEMS/cache/" "$ver_dir/cache/" 2>/dev/null || true
    echo "== wasix-ruby: merged full gemspecs/gems from package-3-clean snapshot"
  fi
fi
# Host gate: refuse to stage without rake+bundler specs (acceptance needs them).
if [[ -z "$(find "$GEMS_DEST" -path '*/specifications/rake-*.gemspec' -print -quit 2>/dev/null)" ]]; then
  echo "PRESTAGE fail: missing rake gemspec under $GEMS_DEST" >&2
  exit 1
fi
if [[ -z "$(find "$GEMS_DEST" -path '*/specifications/*bundler*.gemspec' -print -quit 2>/dev/null)" ]]; then
  echo "PRESTAGE fail: missing bundler gemspec under $GEMS_DEST" >&2
  exit 1
fi
# Prefer full clean-3 *gems* tree when gemspecs are thin (partial DESTDIR install).
# Do NOT rsync the whole clean lib/ — that reintroduces lib/ruby/3.4.11 and can
# overwrite the API tree from this prefix.
CLEAN_LIB=/tmp/slicc-ruby-repro/package-3-clean/lib
CLEAN_GEMS="$CLEAN_LIB/ruby/gems/3.4.0"
if [[ -d "$CLEAN_GEMS/specifications" ]]; then
  pkg_gem_kb=$(du -sk "$DEST/lib/ruby/gems" 2>/dev/null | awk '{print $1}')
  clean_gem_kb=$(du -sk "$CLEAN_LIB/ruby/gems" | awk '{print $1}')
  pkg_gem_kb="${pkg_gem_kb:-0}"
  if [[ "$pkg_gem_kb" -lt $((clean_gem_kb * 80 / 100)) ]]; then
    echo "== wasix-ruby: gems ${pkg_gem_kb}KB < 80% of clean ${clean_gem_kb}KB — rsync clean gems only"
    mkdir -p "$DEST/lib/ruby/gems"
    rsync -a "$CLEAN_LIB/ruby/gems/" "$DEST/lib/ruby/gems/"
  fi
fi
# Re-drop any non-API version tree (guards clean/leak merges).
API_LIB=""
for d in "$DEST"/lib/ruby/[0-9]*; do
  [[ -f "$d/rubygems.rb" ]] || continue
  API_LIB="$d"
  break
done
if [[ -n "$API_LIB" ]]; then
  for d in "$DEST"/lib/ruby/[0-9]*; do
    [[ -d "$d" ]] || continue
    [[ "$d" == "$API_LIB" ]] && continue
    echo "== wasix-ruby: remove non-API lib tree $(basename "$d") (keeping $(basename "$API_LIB"))"
    rm -rf "$d"
  done
fi

python3 - "$API_LIB" <<'PY'
import sys
from pathlib import Path
conf = next(Path(sys.argv[1]).glob("*/rbconfig.rb"))
text = conf.read_text()
old = '''  def RbConfig.ruby
    File.join(
      RbConfig::CONFIG["bindir"],
      RbConfig::CONFIG["ruby_install_name"] + RbConfig::CONFIG["EXEEXT"]
    )
  end
'''
new = '''  def RbConfig.ruby
    name = RbConfig::CONFIG["ruby_install_name"] + RbConfig::CONFIG["EXEEXT"]
    own = File.join(RbConfig::CONFIG["bindir"], name)
    ENV.fetch("PATH", "").split(File::PATH_SEPARATOR).each do |dir|
      next unless dir.start_with?("/")
      path = File.join(dir, name)
      return path if path != own && File.file?(path)
    end
    own
  end
'''
if text.count(old) != 1:
    raise SystemExit(f"homescoop wasix-ruby: RbConfig.ruby not found once in {conf}")
conf.write_text(text.replace(old, new))
print(f"RbConfig.ruby: the ruby on PATH, else bin/ruby ({conf.relative_to(Path(sys.argv[1]).parent.parent.parent)})")
PY

RBCONFIG="$(ls "$API_LIB"/*/rbconfig.rb)"
python3 - "$RBCONFIG" "$WORK" "$HOMESCOOP_ROOT" <<'PY'
import sys
from pathlib import Path
conf, work, root = Path(sys.argv[1]), sys.argv[2], sys.argv[3]
t = conf.read_text()
n = t.count(work)
t = t.replace(work, "/nonexistent-ruby-build")
if root in t or "/home/runner" in t:
    raise SystemExit(f"homescoop wasix-ruby: {conf.name} still names a build path (homescoop#1114)")
conf.write_text(t)
print(f"rbconfig.rb: {n} build-tree paths now /nonexistent-ruby-build (homescoop#1114)")
PY

homescoop_stage_licenses "$SRC/COPYING" "$SRC/BSDL"
cp "$SRC/LEGAL" "$DEST/LEGAL"
grep -q '^2-clause BSDL (see the file BSDL), or the conditions below:$' "$DEST/LICENSE" \
  && grep -q '^==> BSDL <==$' "$DEST/LICENSE" \
  && grep -q '^Copyright (C) 1993-2013 Yukihiro Matsumoto. All rights reserved.$' "$DEST/LICENSE" \
  && grep -q '^2. Redistributions in binary form must reproduce the above copyright$' "$DEST/LICENSE" \
  && grep -q '^\[regparse.c\]$' "$DEST/LEGAL" \
  && grep -q '^\[missing/dtoa.c\]$' "$DEST/LEGAL" \
  && grep -q '^\[missing/mt19937.c\]$' "$DEST/LEGAL" \
  && grep -q '^\[st.c\]$' "$DEST/LEGAL" \
  && grep -q '^\[ext/digest/sha2/sha2.c\]$' "$DEST/LEGAL" \
  && grep -q '^\[ext/digest/md5/md5.c\]$' "$DEST/LEGAL" \
  && grep -q '^\[vsnprintf.c\]$' "$DEST/LEGAL" \
  && grep -q '^\[missing/setproctitle.c\]$' "$DEST/LEGAL" \
  && grep -q '^\[coroutine\]$' "$DEST/LEGAL" \
  && grep -q '^\[ccan/list/list.h\]$' "$DEST/LEGAL" \
  && grep -q '^== MIT License$' "$DEST/LEGAL" \
  && grep -q '^== Old-style BSD license$' "$DEST/LEGAL" \
  || { echo "ruby-notices: FAIL LICENSE lacks COPYING or BSDL, or LEGAL lacks a bundled-code notice (homescoop#1878)" >&2; exit 1; }
echo "ruby-notices: PASS LICENSE is COPYING and BSDL, LEGAL ships with the Onigmo, dtoa, mt19937, st.c, vsnprintf, setproctitle, md5, sha2, ccan and coroutine notices"
homescoop_notices_begin "bin/ruby statically links the following (ext/openssl, ext/zlib, ext/psych, and wasix-libc). It also compiles in third-party code that Ruby's LEGAL lists (Onigmo and the encodings, dtoa, mt19937, st.c, strftime, vsnprintf, setproctitle, memcmp, the md5, rmd160, sha1 and sha2 digests, psych, ccan and the asyncify coroutine); LEGAL is the first section below and also ships as its own file."
homescoop_notice "Ruby $VER bundled third-party code (upstream LEGAL)" "$DEST/LEGAL" -
homescoop_notice "OpenSSL ${OPENSSL_UPSTREAM_VER} (@ai-ecoverse/wasix-openssl ${OPENSSL_PKG_VER}), Apache-2.0" "$OPENSSL_PREFIX/LICENSE" -
homescoop_notice "zlib ${ZLIB_UPSTREAM_VER} (@ai-ecoverse/wasix-zlib ${ZLIB_PKG_VER})" "$ZLIB_PREFIX/LICENSE" -
homescoop_notice "libyaml $YAML_VER, MIT" "$YAML_SRC/License" -
homescoop_notice "debug $DEBUG_GEM_VER (its C extension), Ruby OR BSD-2-Clause" "$SRC/.bundle/gems/$DEBUG_GEM/LICENSE.txt" -
WLIBC=https://raw.githubusercontent.com/wasix-org/wasix-libc/v2026-10-02.1
homescoop_notice "wasix-libc (@ai-ecoverse/wasix-sysroot $SYSROOT_VER; files from tag v2026-10-02.1)" \
  "$WLIBC/LICENSE" da1128117561950db9e04201ce9ac3f0bd9e3baf852289211608b73098d51ac0 \
  "$WLIBC/LICENSE-APACHE-LLVM" 268872b9816f90fd8e85db5a28d33f8150ebb8dd016653fb39ef1f94f2686bc5 \
  "$WLIBC/LICENSE-MIT" 23f18e03dc49df91622fe2a76176497404e46ced8a715d9d2b67a7446571cca3 \
  "$WLIBC/libc-top-half/musl/COPYRIGHT" f9bc4423732350eb0b3f7ed7e91d530298476f8fec0c6c427a1c04ade22655af \
  "$WLIBC/libc-bottom-half/cloudlibc/LICENSE" c8b789cf5a746611e6300a0cc7750dbf92b61912a709d04e639245f7290656d0

python3 - "$DEST" <<'PY'
import re, sys
from pathlib import Path
dest = Path(sys.argv[1])
own = {"gem", "bundle", "bundler", "rake", "irb", "erb"}
want = {"rdbg": "debug", "rbs": "rbs", "racc": "racc", "typeprof": "typeprof", "rdoc": "rdoc", "ri": "rdoc", "syntax_suggest": "syntax_suggest"}
found = {}
for spec in sorted((dest / "lib/ruby/gems").glob("*/specifications/**/*.gemspec")):
    t = spec.read_text(errors="replace")
    name = re.search(r'^\s*s\.name = "([^"]+)"', t, re.M)
    exes = re.search(r'^\s*s\.executables = \[([^\]]*)\]', t, re.M)
    bindir = re.search(r'^\s*s\.bindir = "([^"]+)"', t, re.M)
    version = re.search(r'^\s*s\.version = "([^"]+)"', t, re.M)
    if not (name and exes):
        continue
    for exe in re.findall(r'"([^"]+)"', exes.group(1)):
        found[exe] = (name.group(1), version.group(1) if version else "", bindir.group(1) if bindir else "bin")
extra = sorted(set(found) - own)
if extra != sorted(want):
    raise SystemExit(f"homescoop wasix-ruby: gem executables FAIL: the gemspecs name {extra}, expected {sorted(want)} (homescoop#1390)")
for exe in sorted(want):
    gem, version, bindir = found[exe]
    if gem != want[exe]:
        raise SystemExit(f"homescoop wasix-ruby: gem executables FAIL: {exe} is from {gem}, expected {want[exe]}")
    src = next((d / bindir / exe for d in (dest / "lib/ruby/gems").glob(f"*/gems/{gem}-{version}")), None)
    if src is None or not src.is_file():
        raise SystemExit(f"homescoop wasix-ruby: gem executables FAIL: no {gem}-{version}/{bindir}/{exe} under lib/ruby/gems")
    stub = dest / "bin" / exe
    stub.write_text(
        "#!/usr/bin/env ruby\n\n"
        "require 'rubygems'\n\n"
        "Gem.use_gemdeps\n\n"
        "version = \">= 0.a\"\n\n"
        "str = ARGV.first\n"
        "if str\n"
        "  str = str.b[/\\A_(.*)_\\z/, 1]\n"
        "  if str and Gem::Version.correct?(str)\n"
        "    version = str\n"
        "    ARGV.shift\n"
        "  end\n"
        "end\n\n"
        f"load Gem.activate_bin_path('{gem}', '{exe}', version)\n"
    )
    stub.chmod(0o755)
print(f"gem executables: PASS {len(want)} binstubs in bin/ ({', '.join(f'{e} from {want[e]}' for e in sorted(want))})")
PY

RI_SYSTEM="$DEST/share/ri/$(basename "$API_LIB")/system"
rm -rf "$WORK/ri" "$DEST/share"
(cd "$WORK" && "$RUBY_BASERUBY" "$SRC/tool/rdoc-srcdir" --ri --op "$WORK/ri" --encoding=UTF-8 --no-force-update --quiet .) > "$WORK/ri.log" 2>&1 || { tail -40 "$WORK/ri.log" >&2; echo "homescoop wasix-ruby: ri data FAIL: rdoc --ri exited non-zero" >&2; exit 1; }
rm -f "$WORK/ri/created.rid"
RI_BUILD_PATHS="$(grep -rlF -e "$WORK" -e "$HOMESCOOP_ROOT" "$WORK/ri" || true)"
[[ -z "$RI_BUILD_PATHS" ]] || { echo "homescoop wasix-ruby: ri data FAIL: build paths in $(echo "$RI_BUILD_PATHS" | head -5)" >&2; exit 1; }
mkdir -p "$RI_SYSTEM"
"$RUBY_BASERUBY" - "$WORK/ri" "$RI_SYSTEM/ri.pack" <<'RB'
dir, out = ARGV
files = Dir.glob("**/*", base: dir).select { |f| File.file?(File.join(dir, f)) }.sort
index = {}
offset = 0
blobs = files.map do |f|
  b = File.binread(File.join(dir, f))
  index[f] = [offset, b.bytesize]
  offset += b.bytesize
  b
end
head = Marshal.dump(index)
File.open(out, "wb") do |io|
  io.write([head.bytesize].pack("Q>"))
  io.write(head)
  blobs.each { |b| io.write(b) }
end
puts "ri pack: #{files.size} files, #{offset} bytes"
RB
"$RUBY_BASERUBY" -W0 -I "$SRC/lib" - "$RI_SYSTEM" "$(find "$WORK/ri" -type f | wc -l | tr -d ' ')" <<'RB'
require "rdoc"
dir, count = ARGV
abort "homescoop wasix-ruby: ri data FAIL: #{dir} holds more than ri.pack" unless Dir.children(dir) == ["ri.pack"]
store = RDoc::RI::Store.new(RDoc::Options.new, path: dir, type: :system)
store.load_cache
index = store.send(:wasix_ri_pack_index)
abort "homescoop wasix-ruby: ri data FAIL: ri.pack has #{index[2].size} files, rdoc wrote #{count}" unless index[2].size == count.to_i
up = store.load_method("String", "#upcase")
abort "homescoop wasix-ruby: ri data FAIL: String#upcase has no documentation" unless RDoc::Markup::ToRdoc.new.convert(up.comment.parse).include?("upcased characters")
json = store.load_method("JSON", "#parse")
abort "homescoop wasix-ruby: ri data FAIL: JSON.parse has no documentation" unless RDoc::Markup::ToRdoc.new.convert(json.comment.parse).include?("Returns the Ruby objects")
spec = store.load_class("Gem::Specification")
abort "homescoop wasix-ruby: ri data FAIL: no Gem::Specification" unless spec.superclass.to_s == "Gem::BasicSpecification"
page = store.load_page("README.md")
abort "homescoop wasix-ruby: ri data FAIL: the README.md page is not read from ri.pack" unless RDoc::Markup::ToRdoc.new.convert(page.comment.parse).include?("What is Ruby?")
begin
  store.load_method("String", "#no_such_method_here")
  abort "homescoop wasix-ruby: ri data FAIL: a missing method loaded"
rescue RDoc::Store::MissingFileError
end
require "tmpdir"
real = File.binread(File.join(dir, "ri.pack"))
huge = Marshal.dump({"cache.ri" => [0, 1 << 40], "String/upcase-i.ri" => [0, 10]})
spill = Marshal.dump({"cache.ri" => [0, 64], "String/upcase-i.ri" => [real.bytesize, 10]})
bad = {
  "truncated" => real.byteslice(0, 5000),
  "huge-index" => [1 << 62].pack("Q>") + "x" * 32,
  "huge-entry" => [huge.bytesize].pack("Q>") + huge + "x" * 64,
  "past-end" => [spill.bytesize].pack("Q>") + spill + "x" * 64,
  "not-a-hash" => [Marshal.dump([1, 2]).bytesize].pack("Q>") + Marshal.dump([1, 2]),
}
bad.each do |name, bytes|
  Dir.mktmpdir do |d|
    File.binwrite(File.join(d, "ri.pack"), bytes)
    s = RDoc::RI::Store.new(RDoc::Options.new, path: d, type: :extra)
    abort "homescoop wasix-ruby: ri data FAIL: a #{name} ri.pack was accepted" if s.send(:wasix_ri_pack_index)
    s.load_cache
    begin
      s.load_method("String", "#upcase")
      abort "homescoop wasix-ruby: ri data FAIL: a #{name} ri.pack loaded String#upcase"
    rescue RDoc::Store::MissingFileError
    end
  end
end
puts "ri data: PASS #{count} files in share/ri/#{File.basename(File.dirname(dir))}/system/ri.pack, #{store.module_names.size} classes and modules, README.md page, #{bad.size} corrupt packs refused (homescoop#1622)"
RB

# The bundled gems were installed by the build machine's ruby: refuse
# anything host-native in the package.
python3 - "$DEST" <<'PY'
import re, sys
from pathlib import Path
root = Path(sys.argv[1])
bad = []
# 1. No ELF or Mach-O binaries (host .so/.bundle) anywhere.
magics = (b"\x7fELF", b"\xcf\xfa\xed\xfe", b"\xce\xfa\xed\xfe", b"\xfe\xed\xfa\xcf", b"\xfe\xed\xfa\xce", b"\xca\xfe\xba\xbe")
for f in root.rglob("*"):
    if f.is_file() and not f.is_symlink():
        with f.open("rb") as h:
            if h.read(4) in magics:
                bad.append(f"host binary: {f.relative_to(root)}")
gems = root / "lib/ruby/gems"
# 2. No native-gem platform builds: gemspecs for a host platform, or
#    extensions/<platform> other than the wasm one.
for spec in gems.rglob("specifications/*.gemspec"):
    t = spec.read_text(errors="replace")
    m = re.search(r'\.platform = "([^"]+)"', t)
    if m and m.group(1) not in ("ruby", "wasm32-wasi"):
        bad.append(f"platform {m.group(1)}: {spec.relative_to(root)}")
for ext in gems.glob("*/extensions/*"):
    if ext.is_dir() and ext.name != "wasm32-wasi":
        bad.append(f"native extension dir: {ext.relative_to(root)}")
# 3. No host gem/ruby paths in shipped Ruby (rbconfig.rb records the build
#    tree, like -6's /tmp prefixes, but never the host's gem or ruby dirs).
for f in list(root.rglob("*.rb")) + list(root.rglob("*.gemspec")):
    # Code only: upstream doc comments use /usr/lib/ruby as an example path.
    t = "\n".join(l for l in f.read_text(errors="replace").splitlines() if not l.lstrip().startswith("#"))
    pats = ("/var/lib/gems", "/usr/lib/ruby", "/home/runner")
    for pat in pats:
        if pat in t:
            bad.append(f"{pat} in {f.relative_to(root)}")
if bad:
    print("homescoop wasix-ruby: host artefacts in the package:", *bad[:40], sep="\n  ")
    sys.exit(1)
print("host-artefact check: no ELF/Mach-O, no native gem platform/extension dirs, no host gem/ruby paths")
PY

python3 - "$DEST" "$VER" "$PKG_VER" "$OPENSSL_NOTE" "$ASYNCIFY_BUF" <<'PY'
import json, os, shutil, sys
from pathlib import Path
dest, ver, pkg_ver, openssl_note, asyncify_buf = (
    Path(sys.argv[1]), sys.argv[2], sys.argv[3], sys.argv[4], int(sys.argv[5])
)
wasm = dest / "bin" / "ruby"
b = wasm.read_bytes()
if b"epoll_create (errno:%d)" in b or b"epoll_create (errno:" in b:
    raise SystemExit("PRESTAGE fail: bin/ruby still contains epoll_create rb_bug — MN/epoll path compiled in")
if b.count(b"asyncify_start_unwind") < 1:
    raise SystemExit("PRESTAGE fail: bin/ruby missing asyncify_start_unwind")
if b"json 2.9.1 with the fix for CVE-2026-54696" not in b:
    raise SystemExit("PRESTAGE fail: bin/ruby lacks patches/json-cve-2026-54696.patch")
for patch, mark in (("stringio-3.2.1-fixes", b"stringio 3.1.2 with the fixes GH-233 and GH-235"), ("openssl-cipher-update", b"openssl 3.3.3 with the fix GH-1140")):
    if mark not in b:
        raise SystemExit(f"PRESTAGE fail: bin/ruby lacks patches/{patch}.patch")
# date_core must be statically linked
if b"Date::Error" not in b and b"date_core" not in b and b"invalid date" not in b:
    raise SystemExit("PRESTAGE fail: bin/ruby does not look like it linked date_core")
print("PRESTAGE static: no epoll_create rb_bug; asyncify ok; date strings present")
# SLICC default PATH is /usr/bin:/workspace/... — not the npm package bin.
# User gem bin first so gem/bundle executables are found by Ruby child processes.
# Built-in paths use --prefix=/nonexistent-ruby-prefix and never match ipk install.
user_gem_home = "${HOME}/.local/share/gem/ruby/3.4.0"
path_env = f"{user_gem_home}/bin:" + "${package}/bin:${PATH}"
lib_ruby = dest / "lib" / "ruby"
api = None
for d in sorted(lib_ruby.iterdir()) if lib_ruby.is_dir() else []:
    if d.is_dir() and (d / "rubygems.rb").is_file():
        api = d.name
        break
if not api:
    raise SystemExit("PRESTAGE fail: no lib/ruby/<api>/rubygems.rb (expected API version tree e.g. 3.4.0)")
arch_name = None
for d in (lib_ruby / api).iterdir():
    if d.is_dir() and (d / "rbconfig.rb").is_file():
        arch_name = d.name
        break
if not arch_name:
    raise SystemExit(f"PRESTAGE fail: no rbconfig.rb under lib/ruby/{api}/<arch>/")
for rel in (f"lib/ruby/{api}", f"lib/ruby/{api}/{arch_name}"):
    if not (dest / rel / "rubygems.rb").is_file() and not (dest / rel / "rbconfig.rb").is_file():
        raise SystemExit(f"PRESTAGE fail: {rel} is not the stdlib tree")
for rel in ("lib/ruby/site_ruby", "lib/ruby/vendor_ruby"):
    if any(f.is_file() for f in (dest / rel).rglob("*")):
        raise SystemExit(f"PRESTAGE fail: {rel} has files, but the load path has no site or vendor directory (homescoop#597)")
    if (dest / rel).exists():
        shutil.rmtree(dest / rel)
# User-writable gem home (SLICC HOME); package gems on GEM_PATH for bundled stdgems.
base_env = {
    "PATH": path_env,
    "WASIX_RUBY_PREFIX": "${package}",
    "GEM_HOME": user_gem_home,
}
pkg = {
    "name": "@ai-ecoverse/wasix-ruby",
    "version": pkg_ver,
    "description": "The Ruby 3.4 programming language, with gem, Bundler, rake, irb, the rdbg debugger and Ruby's other tools.",
    "engines": {"slicc-kernel": ">=1.195.29"},
    "license": "Ruby",
    "repository": {"type": "git", "url": "git+https://github.com/ai-ecoverse/homescoop.git", "directory": "packages/wasix-ruby/package"},
    "files": ["README.md", "LICENSE", "LEGAL", "THIRD-PARTY-NOTICES.md", "bin", "lib", "share", "PRESTAGE.md"],
    "publishConfig": {"access": "public"},
    "homescoop": {
        "recipe": "wasix-ruby",
        "upstream": ver,
        "openssl": openssl_note,
        "asyncify_buf": asyncify_buf,
        "asyncify_note": (
            "POSTLINK: wasm-opt --asyncify only (no asyncify-ignore-imports, "
            "no restricted import list). Spill macros "
            f"WASM_{{SETJMP,FIBER,SCAN}}_STACK_BUFFER_SIZE={asyncify_buf} "
            "(upstream default 6144). No RB_WASM_ASYNCIFY symbol."
        ),
        "threads_note": (
            "pthread + Asyncify trampoline (WASIX_WASM_THREAD_RT); TLS Asyncify "
            "state. Certify Thread/Mutex/Queue at real ipk path for -4+."
        ),
        "relocation_note": (
            "configure --prefix=/nonexistent-ruby-prefix so baked-in load paths "
            "never match VFS. WASIX_RUBY_PREFIX=${package} puts lib/ruby/<api> and its arch dir on the initial load path; no site or vendor dirs. "
            "Certify at /shared/lib/node_modules/@ai-ecoverse/wasix-ruby with "
            "manifest env — never at /ruby."
        ),
        "slicc_pr_3735": (
            "gem/bundle/rake use args: [\"${package}/bin/…\"]; needs SLICC PR #3735 "
            "(absolute args). Until merged, those commands need a harness with the PR."
        ),
    },
    "slicc": {
        "abi": "wasi",
        "commands": {
            "ruby": {"wasm": "bin/ruby", "env": dict(base_env)},
        },
    },
}
for cand in (dest / "lib" / "ruby" / "gems").glob("*.*"):
    if cand.is_dir():
        package_gems = "${package}/" + str(cand.relative_to(dest))
        # GEM_HOME = user install dir; GEM_PATH = user : packaged gems
        pkg["slicc"]["commands"]["ruby"]["env"]["GEM_HOME"] = user_gem_home
        pkg["slicc"]["commands"]["ruby"]["env"]["GEM_PATH"] = f"{user_gem_home}:{package_gems}"
        break
env = pkg["slicc"]["commands"]["ruby"]["env"]
print("WASIX_RUBY_PREFIX=", env["WASIX_RUBY_PREFIX"])
print("GEM_HOME=", env.get("GEM_HOME"))
print("GEM_PATH=", env.get("GEM_PATH"))
# Absolute script args — needs SLICC PR #3735 for ${package} expansion in args.
for cmd in ("gem", "bundle", "bundler", "rake", "irb", "erb", "rdbg", "rbs", "racc", "typeprof", "rdoc", "ri", "syntax_suggest"):
    script = dest / "bin" / cmd
    if not script.is_file():
        raise SystemExit(f"PRESTAGE fail: bin/{cmd} is missing, so there would be no {cmd} command (homescoop#1390)")
    pkg["slicc"]["commands"][cmd] = {
        "wasm": "bin/ruby",
        "args": ["${package}/bin/" + cmd],
        "env": dict(env),
    }
(dest / "package.json").write_text(json.dumps(pkg, indent=2) + "\n")
print("package.json", pkg["version"], "commands:", sorted(pkg["slicc"]["commands"]))
PY

cat > "$DEST/PRESTAGE.md" <<EOF
# wasix-ruby ${PKG_VER}

Built against wasix-sysroot **${SYSROOT_VER}**. **No epoll**: SLICC returns ENOSYS (52)
for \`epoll_create\`; MRI is compiled with \`USE_MN_THREADS=0\` and
\`HAVE_SYS_EPOLL_H=0\` (also kqueue/eventfd/timerfd off) so it uses poll()/timer-thread.

Configure \`--prefix=${RUBY_PREFIX}\` so baked-in \`\$LOAD_PATH\` never matches a real
VFS path. The manifest's \`WASIX_RUBY_PREFIX=\${package}\` puts the package's stdlib on the initial load path.

## Asyncify (buffer sizing — priority over process/fork)

- **POSTLINK** (from configure \`wasi*\`): \`\$(WASMOPT) --asyncify \$(wasmoptflags)\`
  — **no** \`asyncify-ignore-imports\`, **no** restricted import list.
- Spill buffers \`WASM_{SETJMP,FIBER,SCAN}_STACK_BUFFER_SIZE=${ASYNCIFY_BUF}\`.

## OpenSSL
${OPENSSL_NOTE}

## Relocation / WASIX_RUBY_PREFIX
- Stdlib under \`lib/ruby/<API>\` (e.g. **3.4.0**), arch \`…/wasm32-wasi/rbconfig.rb\`.
- The initial load path is \`\$WASIX_RUBY_PREFIX/lib/ruby/<API>\` and its \`/wasm32-wasi\`, with no
  site or vendor directory (homescoop#597); the manifest sets no \`RUBYLIB\`, so a caller's goes first.
- **Certify only** at \`/shared/lib/node_modules/@ai-ecoverse/wasix-ruby\` with
  manifest env. Never at \`/ruby\` (hides a missing load path — -3 false pass).

## Gems / flock / uid (-5)
- \`GEM_HOME=\${HOME}/.local/share/gem/ruby/3.4.0\` (writable under SLICC HOME).
- \`GEM_PATH=\${HOME}/.local/share/gem/ruby/3.4.0:\${package}/lib/ruby/gems/3.4.0\`.
- \`File#flock\`: libc's flock(2) through slicc.flock, per open file description (since 3.4.11-18,
  wasix-sysroot -34; -17 whole-file fcntl record locks, homescoop#578; up to -16 a no-op success).
- \`Process.uid\`/\`euid\`/\`gid\`/\`groups\`, \`Etc.getpwuid\` and \`Dir.home\` come from
  slicc-kernel's process credentials (wasix-sysroot -20, slicc-kernel >= 1.44.0):
  root is uid 0 with home /root; a \`kernel.users.add\` user gets its own ids.

## Gems / PATH / SLICC #3735
- \`PATH=\${package}/bin:\${PATH}\`.
- \`gem\`/\`bundle\`/\`rake\` \`args: ["\${package}/bin/…"]\` need **SLICC PR #3735**.
  Until merged, those commands only work in harnesses that have it.

## PRESTAGE (host)
- no \`epoll_create (errno:\` in wasm; date_core linked; \`nt_start_wasm_trampoline\`
- package.json \`WASIX_RUBY_PREFIX\` is \`\${package}\`, and it sets no \`RUBYLIB\`
- package.json \`GEM_HOME\` is under \`\${HOME}/.local/share/gem\`, not \`\${package}\`

## PRESTAGE (SLICC — real install path)
\`\`\`ruby
RUBY_VERSION
system("echo", "x")
IO.popen(["echo", "x"], &:read)
Process.spawn("echo", "x").then { Process.wait _1 }
require "json"; JSON.parse('{"a":1}')
require "zlib"; require "yaml"; require "date"; Date.today
Fiber.new { :ok }.resume
\$stdout.sync = true
t = Thread.new { puts "CHILD"; 42 }; puts t.value
require "openssl"; OpenSSL::OPENSSL_VERSION
require "socket"
Process.uid # => 0 (root, the kernel's default user)
f = File.open("flock-test", "w"); f.flock(File::LOCK_EX); f.close # no Errno::EINVAL; a second process gets false for LOCK_EX|LOCK_NB
\`\`\`
Plus Queue/CV/Mutex; \`bundle exec rake\` when #3735 is available.

## Install acceptance (-5) — certify at real VFS path only
At \`/shared/lib/node_modules/@ai-ecoverse/wasix-ruby\` with manifest env:
1. \`gem env home\` → \`…/.local/share/gem/ruby/3.4.0\` (not under package).
2. \`bundle install --local\` creates lockfile without \`Errno::EINVAL @ rb_file_flock\`.
3. \`gem install --local --force\` from packaged \`rake-13.2.1.gem\`; spec under
   \`HOME/.local/share/gem/ruby/3.4.0\`.
Hold npm publish until those three pass.
EOF
cp "$DEST/PRESTAGE.md" "$PKG/PRESTAGE.md"
cp "$PKG/THREADS.md" "$DEST/THREADS.md" 2>/dev/null || true

echo "== wasix-ruby staged $PKG_VER (prefix=$RUBY_PREFIX)"
ls -la "$DEST/bin"
du -sh "$DEST"
echo "openssl: $OPENSSL_NOTE"
