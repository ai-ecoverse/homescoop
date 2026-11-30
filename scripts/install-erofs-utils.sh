#!/usr/bin/env bash
# install-erofs-utils.sh <dest-dir>: mkfs.erofs, fsck.erofs and dump.erofs
# for the recipes that read or write erofs images (slicc-alpine, slicc-debian,
# slicc-box64, wine64-fs), built for the build machine from pinned sources:
# erofs-utils 1.9.4 (the version unkernel's distro images are made with,
# guest/tools/pins.sh) with zstd 1.5.7 linked in statically, so the bytes of
# an image depend on these pins and not on the host's libzstd. Nothing else
# optional (no lz4, which unkernel's kernel can't read, no lzma, zlib, uuid,
# selinux, FUSE or remotes) and single-threaded compression, so an image is
# the same on every run. Prints the exports that put them on PATH.
# Needs cc, make, autoreconf (autoconf, automake, libtool), pkg-config and curl.
set -euo pipefail
DEST="${1:?usage: install-erofs-utils.sh <dest-dir>}"
EROFS_UTILS_VERSION=1.9.4
EROFS_UTILS_URL="https://git.kernel.org/pub/scm/linux/kernel/git/xiang/erofs-utils.git/snapshot/erofs-utils-$EROFS_UTILS_VERSION.tar.gz"
EROFS_UTILS_SHA256=7d135aa2550326a5acf20f53c518aea5a8900015ce50700044e40f818c31dd80
EROFS_UTILS_MIRROR="https://github.com/erofs/erofs-utils/archive/refs/tags/v$EROFS_UTILS_VERSION.tar.gz"
ZSTD_VERSION=1.5.7
ZSTD_URL="https://github.com/facebook/zstd/releases/download/v$ZSTD_VERSION/zstd-$ZSTD_VERSION.tar.gz"
ZSTD_SHA256=eb33e51f49a15e023950cd7825ca74a4a2b43db8354825ac24fc1b7ee09e6fa3

want="erofs-utils $EROFS_UTILS_VERSION $EROFS_UTILS_SHA256 zstd $ZSTD_VERSION $ZSTD_SHA256"
dir="$DEST/erofs-utils-$EROFS_UTILS_VERSION-zstd-$ZSTD_VERSION"
stamp="$dir/.homescoop-erofs-utils"
if [[ -x "$dir/bin/mkfs.erofs" && -f "$stamp" && "$(cat "$stamp")" == "$want" ]]; then
  echo "== install-erofs-utils: $dir already built" >&2
  printf 'export PATH=%q:"$PATH"\n' "$dir/bin"
  exit 0
fi

fetch() {
  local url="$1" sha="$2" out="$3" mirror="${4:-}"
  curl -fsSL --retry 5 --retry-all-errors --retry-delay 2 "$url" -o "$out.part" ||
    { [[ -n "$mirror" ]] && curl -fsSL --retry 5 --retry-all-errors --retry-delay 2 "$mirror" -o "$out.part"; }
  echo "$sha  $out.part" | shasum -a 256 -c - >&2
  mv "$out.part" "$out"
}

rm -rf "$dir"
mkdir -p "$dir/src" "$dir/zstd" "$dir/bin"
echo "== install-erofs-utils: erofs-utils $EROFS_UTILS_VERSION, zstd $ZSTD_VERSION → $dir" >&2
fetch "$ZSTD_URL" "$ZSTD_SHA256" "$dir/src/zstd.tar.gz"
fetch "$EROFS_UTILS_URL" "$EROFS_UTILS_SHA256" "$dir/src/erofs-utils.tar.gz" "$EROFS_UTILS_MIRROR"
tar -xzf "$dir/src/zstd.tar.gz" -C "$dir/src"
tar -xzf "$dir/src/erofs-utils.tar.gz" -C "$dir/src"
jobs="$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 2)"
make_cmd="$(command -v gmake || command -v make)"
(
  unset CC CFLAGS CPPFLAGS LDFLAGS
  "$make_cmd" -s -C "$dir/src/zstd-$ZSTD_VERSION/lib" -j"$jobs" libzstd.a ZSTD_LIB_DEPRECATED=0 ZSTD_LEGACY_SUPPORT=0 ZSTD_MULTITHREAD_SUPPORT=0 >&2
  cp "$dir/src/zstd-$ZSTD_VERSION/lib/libzstd.a" "$dir/src/zstd-$ZSTD_VERSION/lib/zstd.h" "$dir/src/zstd-$ZSTD_VERSION/lib/zstd_errors.h" "$dir/zstd/"
  cd "$dir/src/erofs-utils-$EROFS_UTILS_VERSION"
  ./autogen.sh >/dev/null 2>&1
  ./configure --quiet --disable-shared --enable-static --disable-multithreading \
    --disable-lz4 --disable-lzma --without-zlib --without-libdeflate --without-uuid \
    --without-xxhash --without-libcurl --without-openssl --without-libxml2 --without-json-c \
    --without-libnl3 --without-selinux --disable-fuse \
    --with-libzstd libzstd_CFLAGS="-I$dir/zstd" libzstd_LIBS="-L$dir/zstd -lzstd" \
    CPPFLAGS="-I$dir/zstd" LDFLAGS="-L$dir/zstd" >&2
  "$make_cmd" -s -j"$jobs" >&2
)
for t in mkfs fsck dump; do
  cp "$dir/src/erofs-utils-$EROFS_UTILS_VERSION/$t/$t.erofs" "$dir/bin/$t.erofs"
done
rm -rf "$dir/src"
"$dir/bin/mkfs.erofs" --version >&2
"$dir/bin/mkfs.erofs" --help 2>&1 | grep -q zstd || { echo "install-erofs-utils: mkfs.erofs has no zstd" >&2; exit 1; }
printf '%s\n' "$want" >"$stamp"
printf 'export PATH=%q:"$PATH"\n' "$dir/bin"
