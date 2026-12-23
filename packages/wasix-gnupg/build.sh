#!/usr/bin/env bash
# Cross-build GnuPG 2.5 and its libraries for slicc WASIX via wasixcc.
#
# - npth needs pthreads and gpg-agent is a threaded daemon on an AF_UNIX
#   socket: WASIX (real threads), not Emscripten.
# - No Asyncify anywhere: every spawn is posix_spawn (proc_spawn3) and
#   gpg-agent --daemon detaches by spawning itself (patches/).
# - Needs wasix-sysroot >= 2025.9.30-17: its libc reports files as the realm
#   user's (st_uid/st_gid = getuid()), which GnuPG's homedir checks require
#   (-15), and sets and reads file modes through slicc-kernel's slicc_fs
#   imports, so keys are 600 and private-keys-v1.d 700 (-17, homescoop#169).
set -euo pipefail

HOMESCOOP_ROOT="${HOMESCOOP_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}"
# shellcheck source=/dev/null
source "$HOMESCOOP_ROOT/scripts/build-common.sh"
homescoop_load_recipe wasix-gnupg

PKG="$HOMESCOOP_PKG"
DEST="$PKG/package"
VER="$VERSION"
# The npm version (upstream-N) comes from the committed package.json, read
# before staging rewrites it, and must start with the recipe's version.
PKG_VER="$(node -p "require('$DEST/package.json').version")"
[[ "$PKG_VER" == "$VER-"* ]] || { echo "homescoop: package.json version $PKG_VER does not start with $VER-" >&2; exit 1; }
WORK="${WASIX_GNUPG_WORK:-$PKG/.work}"
SRCS="$WORK/src"
BUILD="$WORK/build"
PREFIX="$WORK/prefix"
JOBS="${HOMESCOOP_JOBS:-$(nproc 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null || echo 4)}"

for source in libgpg_error npth libgcrypt libassuan libksba; do
  homescoop_load_recipe wasix-gnupg --source "$source"
done
LIBS=(
  "libgpg-error $LIBGPG_ERROR_VER $LIBGPG_ERROR_SHA $LIBGPG_ERROR_URL"
  "npth $NPTH_VER $NPTH_SHA $NPTH_URL"
  "libgcrypt $LIBGCRYPT_VER $LIBGCRYPT_SHA $LIBGCRYPT_URL"
  "libassuan $LIBASSUAN_VER $LIBASSUAN_SHA $LIBASSUAN_URL"
  "libksba $LIBKSBA_VER $LIBKSBA_SHA $LIBKSBA_URL"
)

export HOMESCOOP_WASIX_SYSROOT_VERSION=2025.9.30-43
export HOMESCOOP_WASIX_SYSROOT_SHA=e5ecaf322715916aa0f2fc5cc873ead73e9258b13b22aac9ffc9660c9a1e3668
field() { node "$HOMESCOOP_ROOT/scripts/read-recipe.mjs" wasix-gnupg --field "$1"; }
[[ "$HOMESCOOP_WASIX_SYSROOT_VERSION" == "$(field toolchain.wasix_sysroot)" && "$HOMESCOOP_WASIX_SYSROOT_SHA" == "$(field toolchain.wasix_sysroot_sha256)" ]] \
  || { echo "homescoop wasix-gnupg: build.sh's wasix-sysroot pin isn't recipe.yaml's toolchain.wasix_sysroot" >&2; exit 1; }
eval "$(bash "$HOMESCOOP_ROOT/scripts/install-wasixcc.sh" "${WASIX_GNUPG_WASIXCC:-$WORK/wasixcc-$HOMESCOOP_WASIX_SYSROOT_VERSION}")"
SYSROOT_VER="$(node -p "require(process.argv[1]).version" "$WASIXCC_SYSROOT_PREFIX/package.json")"
[[ "$SYSROOT_VER" == "$HOMESCOOP_WASIX_SYSROOT_VERSION" ]] || { echo "homescoop wasix-gnupg: installed wasix-sysroot $SYSROOT_VER, not $HOMESCOOP_WASIX_SYSROOT_VERSION" >&2; exit 1; }
export PATH="$PREFIX/bin:${WASIXCC_PREFIX}/bin:${WASIXCC_LLVM_LOCATION}/bin:$PATH"
export WASIXCC_RUN_WASM_OPT=no
export WASIXCC_WASM_EXCEPTIONS=no
export WASIXCC_PIC=no
export WASIXCC_MODULE_KIND=static-main
export PKG_CONFIG_PATH="$PREFIX/lib/pkgconfig"
# Never pick up a host (Homebrew) gpgrt-config: it answers for darwin.
export GPGRT_CONFIG="$PREFIX/bin/gpgrt-config"
unset CFLAGS CPPFLAGS LDFLAGS CXX PKG_CONFIG_LIBDIR

command -v wasixcc >/dev/null || { echo "homescoop wasix-gnupg: wasixcc not on PATH" >&2; exit 1; }
SYSROOT_LIBC="${WASIXCC_SYSROOT_PREFIX}/sysroot/lib/wasm32-wasi/libc.a"
llvm-ar t "$SYSROOT_LIBC" | grep -qx slicc_stat_owner.o || {
  echo "homescoop wasix-gnupg: $SYSROOT_LIBC predates wasix-sysroot 2025.9.30-15 (no slicc_stat_owner.o)" >&2
  exit 1
}
# List first: grep -q closing the pipe early would fail llvm-nm (pipefail).
SYSROOT_UNDEF="$(llvm-nm -u "$SYSROOT_LIBC" 2>/dev/null)"
grep -q __slicc_fs_fd_chmod <<<"$SYSROOT_UNDEF" || {
  echo "homescoop wasix-gnupg: $SYSROOT_LIBC predates wasix-sysroot 2025.9.30-17 (no slicc_fs imports)" >&2
  exit 1
}

case "$(uname -s)-$(uname -m)" in
  Darwin-arm64) BUILD_TRIPLE=aarch64-apple-darwin ;;
  Darwin-x86_64) BUILD_TRIPLE=x86_64-apple-darwin ;;
  Linux-x86_64) BUILD_TRIPLE=x86_64-pc-linux-gnu ;;
  Linux-aarch64) BUILD_TRIPLE=aarch64-unknown-linux-gnu ;;
  *) echo "homescoop wasix-gnupg: unsupported build host $(uname -s)-$(uname -m)" >&2; exit 1 ;;
esac
CROSS=(--host=wasm32-unknown-wasi --build="$BUILD_TRIPLE"
  CC=wasixcc AR=llvm-ar RANLIB=llvm-ranlib STRIP=llvm-strip)
LIBCONF=("${CROSS[@]}" --prefix="$PREFIX" --disable-shared --enable-static)

mkdir -p "$SRCS" "$BUILD" "$PREFIX"
homescoop_fetch "$SRC_URL" "$SRC_SHA" "$SRCS/gnupg-$VER.tar.bz2"
for lib in "${LIBS[@]}"; do
  read -r name ver sha url <<<"$lib"
  homescoop_fetch "$url" "$sha" "$SRCS/$name-$ver.tar.bz2"
done

unpack() {
  local name="$1" dir="$1-$2" file
  rm -rf "${BUILD:?}/$dir"
  tar xjf "$SRCS/$dir.tar.bz2" -C "$BUILD"
  for file in "$PKG/patches/$name"-*.patch; do
    [[ -f "$file" ]] || continue
    echo "== patch $(basename "$file") ($dir)"
    patch -d "$BUILD/$dir" -p1 -F0 < "$file"
  done
}

build_lib() {
  local name="$1" ver="$2" dir="$1-$2"
  shift 2
  if [[ -f "$BUILD/$dir/.homescoop-installed" && -z "${FORCE:-}" ]]; then
    echo "== $dir already installed"
    return 0
  fi
  unpack "$name" "$ver"
  (
    cd "$BUILD/$dir"
    "$@"
    ./configure "${LIBCONF[@]}" "${EXTRA[@]}" CFLAGS="-O2" > "$BUILD/$dir.configure.log" 2>&1
    make -j"$JOBS" > "$BUILD/$dir.make.log" 2>&1
    make install >> "$BUILD/$dir.make.log" 2>&1
    touch .homescoop-installed
  ) || { echo "homescoop wasix-gnupg: $dir failed; logs in $BUILD/$dir.*.log" >&2; exit 1; }
  echo "== $dir installed"
}

# libgpg-error: no lock-obj for wasm32-unknown-wasi upstream. Ours is
# gen-posix-lock-obj's output for wasix-libc (run under wasmer).
gpgerr_prep() {
  cp "$PKG/patches/lock-obj-pub.wasm32-unknown-wasi.h" src/syscfg/
  # The gpg-error-config self-test hangs cross-compiling; it checks nothing we ship.
  printf '#!/bin/sh\nexit 0\n' > src/gpg-error-config-test.sh.in
}
EXTRA=(--sysconfdir=/etc --disable-doc --disable-tests --disable-languages --disable-nls --enable-threads=posix)
build_lib libgpg-error "$LIBGPG_ERROR_VER" gpgerr_prep
EXTRA=()
build_lib npth "$NPTH_VER" true
EXTRA=(--with-libgpg-error-prefix="$PREFIX" --disable-asm --disable-jent-support
  --enable-random=getentropy --disable-doc --disable-instrumentation-munging)
build_lib libgcrypt "$LIBGCRYPT_VER" true
EXTRA=(--with-libgpg-error-prefix="$PREFIX" --disable-doc)
build_lib libassuan "$LIBASSUAN_VER" true
build_lib libksba "$LIBKSBA_VER" true


GDIR="gnupg-$VER"
unpack gnupg "$VER"
(
  cd "$BUILD/$GDIR"
  # /usr/bin: gpg starts /usr/bin/gpg-agent, which slicc resolves to the
  # installed command; nothing is read from /usr/share (no NLS, no docs).
  ./configure "${CROSS[@]}" --prefix=/usr --sysconfdir=/etc --localstatedir=/var \
    GPGRT_CONFIG="$GPGRT_CONFIG" \
    --with-libgpg-error-prefix="$PREFIX" --with-libgcrypt-prefix="$PREFIX" \
    --with-libassuan-prefix="$PREFIX" --with-ksba-prefix="$PREFIX" --with-npth-prefix="$PREFIX" \
    --disable-gpgsm --disable-scdaemon --disable-dirmngr --disable-keyboxd --disable-tpm2d \
    --disable-doc --disable-gpgtar --disable-wks-tools --disable-tofu --disable-sqlite \
    --disable-libdns --disable-ntbtls --disable-gnutls --disable-ldap --disable-nls \
    --disable-photo-viewers --disable-card-support --disable-dirmngr-auto-start \
    --disable-tests --disable-bzip2 --disable-zip --without-readline \
    CFLAGS="-O2" > "$BUILD/$GDIR.configure.log" 2>&1
  make -j"$JOBS" > "$BUILD/$GDIR.make.log" 2>&1
) || { echo "homescoop wasix-gnupg: $GDIR failed; logs in $BUILD/$GDIR.*.log" >&2; exit 1; }

rm -rf "$DEST/bin" "$DEST/licenses" "$DEST/patches"
mkdir -p "$DEST/bin" "$DEST/licenses" "$DEST/patches"
for b in g10/gpg g10/gpgv agent/gpg-agent tools/gpgconf tools/gpg-connect-agent; do
  cp "$BUILD/$GDIR/$b" "$DEST/bin/$(basename "$b").wasm"
done

# GPL-3: the package carries the licenses and the patches; with the
# upstream tarballs listed in SOURCES.md that is the corresponding source.
homescoop_stage_license "$BUILD/$GDIR/COPYING"
for f in COPYING COPYING.LGPL21 COPYING.LGPL3 COPYING.other; do
  cp "$BUILD/$GDIR/$f" "$DEST/licenses/gnupg-$f"
done
cp "$BUILD/libgpg-error-$LIBGPG_ERROR_VER/COPYING.LIB" "$DEST/licenses/libgpg-error-COPYING.LIB"
cp "$BUILD/libgcrypt-$LIBGCRYPT_VER/COPYING.LIB" "$DEST/licenses/libgcrypt-COPYING.LIB"
cp "$BUILD/libgcrypt-$LIBGCRYPT_VER/LICENSES" "$DEST/licenses/libgcrypt-LICENSES"
cp "$BUILD/libassuan-$LIBASSUAN_VER/COPYING.LIB" "$DEST/licenses/libassuan-COPYING.LIB"
cp "$BUILD/libksba-$LIBKSBA_VER/COPYING.LGPLv3" "$DEST/licenses/libksba-COPYING.LGPLv3"
cp "$BUILD/libksba-$LIBKSBA_VER/COPYING.GPLv2" "$DEST/licenses/libksba-COPYING.GPLv2"
cp "$BUILD/npth-$NPTH_VER/COPYING.LIB" "$DEST/licenses/npth-COPYING.LIB"
cp "$PKG"/patches/* "$DEST/patches/"

# The libraries' licences are in licenses/ (above). The wasix libc is linked
# in too; its licence files are pinned by tag (the sysroot is a 2025-09-30
# snapshot of wasix-libc, so this is the nearest earlier tag).
homescoop_notices_begin "The gpg, gpgv, gpg-agent, gpgconf and gpg-connect-agent wasm modules statically link the following (sources in SOURCES.md; the licences are in licenses/ too)."
homescoop_notice "libgpg-error $LIBGPG_ERROR_VER (LGPL-2.1-or-later)" "$DEST/licenses/libgpg-error-COPYING.LIB" -
homescoop_notice "libgcrypt $LIBGCRYPT_VER (LGPL-2.1-or-later)" "$DEST/licenses/libgcrypt-COPYING.LIB" - "$DEST/licenses/libgcrypt-LICENSES" -
homescoop_notice "libassuan $LIBASSUAN_VER (LGPL-2.1-or-later)" "$DEST/licenses/libassuan-COPYING.LIB" -
homescoop_notice "libksba $LIBKSBA_VER (LGPL-3.0-or-later OR GPL-2.0-or-later)" "$DEST/licenses/libksba-COPYING.LGPLv3" - "$DEST/licenses/libksba-COPYING.GPLv2" -
homescoop_notice "npth $NPTH_VER (LGPL-2.1-or-later)" "$DEST/licenses/npth-COPYING.LIB" -
WLIBC=https://raw.githubusercontent.com/wasix-org/wasix-libc/v2026-07-03.1
homescoop_notice "wasix-libc (@ai-ecoverse/wasix-sysroot $SYSROOT_VER; files from tag v2026-07-03.1)" \
  "$WLIBC/LICENSE" da1128117561950db9e04201ce9ac3f0bd9e3baf852289211608b73098d51ac0 \
  "$WLIBC/LICENSE-APACHE-LLVM" 268872b9816f90fd8e85db5a28d33f8150ebb8dd016653fb39ef1f94f2686bc5 \
  "$WLIBC/LICENSE-MIT" 23f18e03dc49df91622fe2a76176497404e46ced8a715d9d2b67a7446571cca3 \
  "$WLIBC/libc-top-half/musl/COPYRIGHT" f9bc4423732350eb0b3f7ed7e91d530298476f8fec0c6c427a1c04ade22655af \
  "$WLIBC/libc-bottom-half/cloudlibc/LICENSE" c8b789cf5a746611e6300a0cc7750dbf92b61912a709d04e639245f7290656d0

{
  echo "# Sources"
  echo
  echo "Upstream tarballs (https://gnupg.org/ftp/gcrypt/), with \`patches/\` applied:"
  echo
  echo "| tarball | sha256 |"
  echo "| --- | --- |"
  echo "| gnupg-$VER.tar.bz2 | \`$SRC_SHA\` |"
  for lib in "${LIBS[@]}"; do
    read -r name ver sha _ <<<"$lib"
    echo "| $name-$ver.tar.bz2 | \`$sha\` |"
  done
  echo
  echo "Build recipe: https://github.com/ai-ecoverse/homescoop/tree/main/packages/wasix-gnupg"
} > "$DEST/SOURCES.md"

python3 - "$DEST" "$VER" "$PKG_VER" <<'PY'
import json, sys
from pathlib import Path
dest, ver, pkg_ver = Path(sys.argv[1]), sys.argv[2], sys.argv[3]
pkg = json.loads((dest / "package.json").read_text())
assert pkg["name"] == "@ai-ecoverse/wasix-gnupg", pkg["name"]
assert pkg["version"] == pkg_ver, (pkg["version"], pkg_ver)
assert pkg["homescoop"]["upstream"] == ver, (pkg["homescoop"]["upstream"], ver)
cmds = pkg["slicc"]["commands"]
assert cmds, "no slicc.commands"
for c in cmds.values():
    assert (dest / c["wasm"]).is_file(), c
assert (dest / "README.md").is_file(), "package/README.md"
print("package.json", pkg_ver, sorted(cmds), "(committed, unchanged)")
PY

echo "== wasix-gnupg staged $PKG_VER"
ls -la "$DEST/bin"
