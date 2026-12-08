#!/usr/bin/env bash
# wasix-openssl: OpenSSL built with the pinned wasixcc in two flavours,
# lib/ (static, non-PIC) and lib-pic/ (-fPIC), plus headers and pkg-config.
set -euo pipefail
ROOT="${HOMESCOOP_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}"
export HOMESCOOP_ROOT="$ROOT"
# shellcheck source=../../scripts/build-common.sh
source "$ROOT/scripts/build-common.sh"
homescoop_load_recipe wasix-openssl

TB="$WORK/openssl-$VERSION.tar.gz"
homescoop_fetch "$SRC_URL" "$SRC_SHA" "$TB"

# The pinned toolchain in WORK: a developer's ~/.wasixcc is neither used nor touched.
eval "$(bash "$ROOT/scripts/install-wasixcc.sh" "$WORK/wasixcc")"
DEST="$HOMESCOOP_PKG/package"
rm -rf "$DEST/lib" "$DEST/lib-pic" "$DEST/include"
JOBS="${HOMESCOOP_JOBS:-$(nproc 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null || echo 4)}"
unset CPPFLAGS LDFLAGS LIBRARY_PATH CPATH C_INCLUDE_PATH SDKROOT
export WASIXCC_RUN_WASM_OPT=no
RELEASE_DATE="$(tar xzOf "$TB" "openssl-$VERSION/VERSION.dat" | sed -n 's/^RELEASE_DATE="\(.*\)"$/\1/p')"
SOURCE_DATE_EPOCH="$(perl -MTime::Local=timegm -e 'my %m; @m{qw(Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec)} = 0 .. 11; ($ARGV[0] =~ /^([1-9]|[12][0-9]|3[01]) ([A-Z][a-z][a-z]) ([0-9]{4})$/ && exists $m{$2}) or die "VERSION.dat RELEASE_DATE \"$ARGV[0]\" is not D Mon YYYY\n"; print timegm(0, 0, 0, $1, $m{$2}, $3)' "$RELEASE_DATE")"
export SOURCE_DATE_EPOCH
BUILT_ON="built on: $(perl -e 'print scalar gmtime $ARGV[0]' "$SOURCE_DATE_EPOCH") UTC"
echo "== wasix-openssl: SOURCE_DATE_EPOCH=$SOURCE_DATE_EPOCH, VERSION.dat's RELEASE_DATE $RELEASE_DATE ($BUILT_ON)"

build_flavour() {
  # wasixcc only builds PIC with wasm exceptions (python's ehpic tree: legacy).
  local dir=$1 pic=$2 eh=no picopt=no-pic
  if [[ "$pic" == yes ]]; then eh=legacy; picopt=; fi
  local bld="$WORK/openssl-$VERSION-$dir"
  rm -rf "$bld" && mkdir -p "$bld"
  tar xzf "$TB" -C "$bld" --strip-components=1
  echo "== wasix-openssl: Configure ($dir: WASIXCC_PIC=$pic, EH=$eh)"
  (
    cd "$bld"
    export WASIXCC_PIC=$pic WASIXCC_WASM_EXCEPTIONS=$eh
    export CC=wasixcc AR=wasixar RANLIB=wasixranlib NM=wasixnm
    export CFLAGS="-O2 -D_WASI_EMULATED_MMAN -D_WASI_EMULATED_SIGNAL -D_WASI_EMULATED_PROCESS_CLOCKS -DUSE_TIMEGM -DOPENSSL_NO_SECURE_MEMORY -DOPENSSL_NO_DGRAM"
    # No -static: OpenSSL's Configure takes -static as disable('static',
    # 'pic', 'threads'), which made -1/-2 thread-unsafe (no OPENSSL_THREADS).
    # no-shared already builds only the static archives.
    # shellcheck disable=SC2086
    ./Configure linux-generic32 no-shared $picopt no-asm no-dso \
      no-tests no-apps no-docs no-afalgeng no-ui-console threads \
      --prefix=/ --libdir=lib --openssldir=/etc/ssl \
      -DUSE_TIMEGM -DOPENSSL_NO_SECURE_MEMORY -DOPENSSL_NO_DGRAM
    perl configdata.pm -d | sed -n '/^Disabled features:/,/^Config target/p' | grep -E '^ +[a-z]' | sed 's/^/   disabled: /'
    if perl configdata.pm -d | sed -n '/^Disabled features:/,/^Config target/p' | grep -qE '^ +threads '; then
      echo "homescoop wasix-openssl: Configure disabled threads ($dir)" >&2
      exit 1
    fi
    make build_generated >/dev/null
    grep -q '^#  define OPENSSL_THREADS$' include/openssl/configuration.h || {
      echo "homescoop wasix-openssl: configuration.h ($dir) lacks OPENSSL_THREADS" >&2
      exit 1
    }
    make -j"$JOBS" libcrypto.a libssl.a >/dev/null
    wasixranlib libcrypto.a
    wasixranlib libssl.a
  )
  # The build date in libcrypto is the pinned one, not today's.
  local strs
  strs="$(strings "$bld/libcrypto.a")"
  grep -qF "$BUILT_ON" <<<"$strs" || {
    echo "homescoop wasix-openssl: libcrypto.a ($dir) lacks '$BUILT_ON'" >&2
    exit 1
  }
  mkdir -p "$DEST/$dir/pkgconfig"
  cp "$bld/libcrypto.a" "$bld/libssl.a" "$DEST/$dir/"
  local pcs="$DEST/$dir/pkgconfig" lib
  for lib in crypto ssl; do
    {
      echo "prefix=\${pcfiledir}/../.."
      echo "libdir=\${prefix}/$dir"
      echo "includedir=\${prefix}/include"
      echo
      echo "Name: OpenSSL-lib$lib"
      echo "Description: OpenSSL lib$lib (homescoop WASIX, $dir)"
      echo "Version: $VERSION"
      [[ $lib == ssl ]] && echo "Requires.private: libcrypto"
      echo "Libs: -L\${libdir} -l$lib"
      [[ $lib == crypto ]] && echo "Libs.private: -pthread"
      echo "Cflags: -I\${includedir}"
    } >"$pcs/lib$lib.pc"
  done
  printf 'prefix=${pcfiledir}/../..\n\nName: OpenSSL\nDescription: OpenSSL (homescoop WASIX, %s)\nVersion: %s\nRequires: libssl libcrypto\n' "$dir" "$VERSION" >"$pcs/openssl.pc"
  # Headers: public include/openssl plus the generated configuration headers.
  mkdir -p "$WORK/openssl-include-$dir"
  rm -rf "$WORK/openssl-include-$dir/openssl"
  cp -R "$bld/include/openssl" "$WORK/openssl-include-$dir/"
  echo "== wasix-openssl: $dir/libcrypto.a $(wc -c <"$DEST/$dir/libcrypto.a" | tr -d ' ') B, libssl.a $(wc -c <"$DEST/$dir/libssl.a" | tr -d ' ') B"
}
build_flavour lib no
build_flavour lib-pic yes

# One include/ for both flavours: the generated headers must agree.
if ! diff -r "$WORK/openssl-include-lib" "$WORK/openssl-include-lib-pic" >/dev/null; then
  echo "homescoop wasix-openssl: the two flavours generated different headers:" >&2
  diff -r "$WORK/openssl-include-lib" "$WORK/openssl-include-lib-pic" >&2 || true
  exit 1
fi
mkdir -p "$DEST/include"
cp -R "$WORK/openssl-include-lib/openssl" "$DEST/include/"

homescoop_stage_licenses "$WORK/openssl-$VERSION-lib/LICENSE.txt"
homescoop_notices_begin "libcrypto.a and libssl.a (both flavours) are OpenSSL itself (LICENSE, Apache-2.0); they are compiled against and meant to be linked with the following."
WLIBC=https://raw.githubusercontent.com/wasix-org/wasix-libc/v2026-07-03.1
homescoop_notice "wasix-libc headers (@ai-ecoverse/wasix-sysroot $(node -p "require(process.argv[1]).version" "$WASIXCC_SYSROOT_PREFIX/package.json"); files from tag v2026-07-03.1)" \
  "$WLIBC/LICENSE" da1128117561950db9e04201ce9ac3f0bd9e3baf852289211608b73098d51ac0 \
  "$WLIBC/LICENSE-MIT" 23f18e03dc49df91622fe2a76176497404e46ced8a715d9d2b67a7446571cca3 \
  "$WLIBC/libc-top-half/musl/COPYRIGHT" f9bc4423732350eb0b3f7ed7e91d530298476f8fec0c6c427a1c04ade22655af
homescoop_assert_no_package_links "$DEST"
echo "== wasix-openssl: staged $VERSION"
