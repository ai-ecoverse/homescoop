set -euo pipefail
S="$B/sysroot53"; rm -rf "$S"; mkdir -p "$S/libc" "$S/patches"
curl -fsSL --retry 5 https://github.com/wasix-org/wasix-libc/archive/refs/tags/v2026-10-02.1.tar.gz -o "$S/libc.tgz"
echo "517e077aec125d5a37e50946375990076c82e198408b8f983fa541c3467b9ee9  $S/libc.tgz" | shasum -a 256 -c -
tar xzf "$S/libc.tgz" -C "$S/libc" --strip-components=1
cp -R "$ROOT/packages/wasix-sysroot/patches/." "$S/patches/"
patch -d "$S/patches" -p1 <"$PKG/sysroot53/sigaction.patch"
for p in futex-eintr futex-zero-timeout; do patch -d "$S/libc" -p1 <"$PKG/sysroot53/$p.patch"; done
L="$WASIXCC_LLVM_LOCATION/bin"; Y="$WASIXCC_SYSROOT_PREFIX"; M="$S/libc/libc-top-half/musl"
LIB="$Y/sysroot-ehpic/lib/wasm32-wasip1/libc.a"
one() {
  "$L/clang" --target=wasm32-wasip1 --sysroot="$Y/sysroot" -resource-dir="$("$L/clang" -print-resource-dir)" -isystem "$Y/sysroot/include" \
    -matomics -mbulk-memory -mmutable-globals -pthread -fno-trapping-math -ftls-model=local-exec -O2 -Wno-parentheses \
    -I"$M/src/include" -I"$M/src/internal" -I"$M/arch/wasm32" -I"$M/arch/generic" -I"$S/libc/libc-top-half/headers/private" \
    -fPIC -fvisibility=default -c "$1" -o "$S/$2.o"
  grep -qx "$2.o" <<<"$("$L/llvm-ar" t "$LIB")"
  "$L/llvm-ar" r "$LIB" "$S/$2.o"
}
one "$S/patches/sigaction.c" sigaction
one "$S/libc/libc-bottom-half/sources/__wasilibc_futex.c" __wasilibc_futex
echo "sysroot53: patched $LIB"
