#!/usr/bin/env bash
# The Blood compiler as a slicc-kernel program (recipe.yaml notes).
set -euo pipefail
ROOT="${HOMESCOOP_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}"
export HOMESCOOP_ROOT="$ROOT"
# shellcheck source=../../scripts/build-common.sh
source "$ROOT/scripts/build-common.sh"
homescoop_load_recipe wasi-blood

field() { node "$HOMESCOOP_ROOT/scripts/read-recipe.mjs" wasi-blood --field "$1"; }
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) host=linux_x64 ;;
  Darwin-arm64) host=macos_arm64 ;;
  *) echo "wasi-blood: no Blood release or wasi-sdk pin for $(uname -sm)" >&2; exit 1 ;;
esac
homescoop_load_recipe wasi-blood --source "blood_$host"
seed_url="BLOOD_$(tr '[:lower:]' '[:upper:]' <<<"$host")_SRC_URL"
seed_sha="${seed_url%URL}SHA"
TARGET=wasm32-wasip1
MY="$HOMESCOOP_PKG/src"
DEST="$HOMESCOOP_PKG/package"
JOBS="$(getconf _NPROCESSORS_ONLN)"

HOMESCOOP_WASI_SDK_VERSION="$(field toolchain.wasi-sdk)"
HOMESCOOP_WASI_SDK_SHA="$(field "toolchain.wasi_sdk_sha256_$host")"
export HOMESCOOP_WASI_SDK_VERSION HOMESCOOP_WASI_SDK_SHA
SDK_TAG="wasi-sdk-${HOMESCOOP_WASI_SDK_VERSION%%.*}"
eval "$(bash "$ROOT/scripts/install-wasi-sdk.sh" "$WORK/$(bash "$ROOT/scripts/install-wasi-sdk.sh" --name)")"
CLANG="$WASI_SDK_PATH/bin/clang"
WASM_LD="$WASI_SDK_PATH/bin/wasm-ld"
BUILTINS="$("$CLANG" "--target=$TARGET" -print-libgcc-file-name)"
test -f "$BUILTINS"

B="$WORK/wasi-blood-$VERSION"
rm -rf "${B:?}" "${DEST:?}/bin"
mkdir -p "$B"/{seed,kernel,src,std,home/cache,rt,obj} "$DEST/bin"
unpack() { # <url> <sha256> <file> <dir> [<leading directories to drop>]
  homescoop_fetch "$1" "$2" "$WORK/$3"
  tar -xzf "$WORK/$3" -C "$4" "--strip-components=${5:-0}"
}
homescoop_fetch "$SRC_URL" "$SRC_SHA" "$WORK/blood-src-$VERSION.tar.gz"
tar -xzf "$WORK/blood-src-$VERSION.tar.gz" -C "$B/src" --strip-components=1
unpack "${!seed_url}" "${!seed_sha}" "blood-$VERSION-$host.tar.gz" "$B/seed"
# The kernel in which blood.wasm compiles its standard library.
KERNEL=1.232.1
unpack "https://registry.npmjs.org/@ai-ecoverse/slicc-kernel/-/slicc-kernel-$KERNEL.tgz" \
  e3f149aa58002a69a609bc7feb03290fbad9e0558121576ff9968a0a93e93334 "slicc-kernel-$KERNEL.tgz" "$B/kernel" 1

echo "== wasi-blood: port the source"
cp -R "$B/src/std" "$B/std/std"
node "$MY/port.mjs" --std "$B/std"
node "$MY/port.mjs" "$B/src"

echo "== wasi-blood: program.o"
bash "$ROOT/scripts/wasi-libc-paths.sh" "$WASI_SDK_PATH" "$TARGET" "$WASI_SYSROOT/lib/$TARGET/libc.a" "$SDK_TAG" "$B/libc"
CFLAGS=("--target=$TARGET" -O2 -Wall -Wextra -Werror -ffunction-sections -fdata-sections)
"$CLANG" "${CFLAGS[@]}" -D_GNU_SOURCE -c "$MY/posix.c" -o "$B/rt/posix.o"
"$CLANG" "${CFLAGS[@]}" -ffreestanding -fno-builtin -c "$MY/program.c" -o "$B/rt/start.o"
# Programs allocate with Blood's own malloc; only the compiler gets libc's.
cp "$B/libc/libc.a" "$B/rt/libc.a"
(cd "$B/rt" && "$WASI_SDK_PATH/bin/llvm-ar" x libc.a dlmalloc.c.obj && "$WASI_SDK_PATH/bin/llvm-ar" d libc.a dlmalloc.c.obj)
"$WASM_LD" -r --strip-debug -o "$B/rt/linked.o" "$B/rt/start.o" "$B/rt/posix.o" "$B/rt/libc.a" "$BUILTINS"
node "$MY/prelink.mjs" "$B/rt/linked.o" "$B/rt/program.o"

echo "== wasi-blood: compile the compiler to LLVM IR"
seed() { (cd "$B/src" && HOME="$B/home" BLOOD_DB="$B/db" BLOOD_CACHE_DIR="$B/home/cache" "$B/seed/blood" "$@"); }
seed load --stage-only .
seed build blood.drive.main --emit-ir --target "$TARGET" -o "$B/ir"
node "$MY/ir-fixup.mjs" "$B/ir" "$B/ir-fixed"

echo "== wasi-blood: blood.wasm"
OBJFLAGS=("--target=$TARGET" -O2 -msimd128 -mbulk-memory -mmutable-globals -msign-ext -mnontrapping-fptoint
  -ffp-contract=off -ffunction-sections -fdata-sections -Wno-override-module)
(cd "$B/ir-fixed" && find . -name '*.ll' -print0 | xargs -0 -P "$JOBS" -I{} "$CLANG" "${OBJFLAGS[@]}" -c {} -o "$B/obj/{}.o")
(cd "$B/obj" && find . -name '*.o' | LC_ALL=C sort) >"$B/objects"
(cd "$B/obj" && "$WASM_LD" -o "$B/blood.wasm" "$B/rt/program.o" "$B/rt/dlmalloc.c.obj" "@$B/objects" "$B/rt/libc.a" "$BUILTINS" \
  --gc-sections --stack-first -z stack-size=67108864 --max-memory=4294967296 --strip-all --fatal-warnings)
# LLVM replaces a call whose type isn't the function's with a trap, and says nothing.
if LC_ALL=C grep -qaF _bitcast_invalid "$B"/obj/*.o; then
  echo "wasi-blood: a call in the compiler's IR doesn't have its function's type" >&2
  LC_ALL=C grep -aohE '[A-Za-z0-9_.$]+_bitcast_invalid' "$B"/obj/*.o | sort -u >&2
  exit 1
fi
cp "$B/blood.wasm" "$B/rt/program.o" "$DEST/bin/"
chmod 755 "$DEST/bin/blood.wasm"

echo "== wasi-blood: blood.wasm compiles its standard library in slicc-kernel $KERNEL"
node "$MY/seal.mjs" "$B/kernel" "$DEST" "$B/std" "$DEST/bin/std-store"

echo "== wasi-blood: the release's share folder, beside blood.wasm where blood looks for it"
cp -R "$B/seed/share" "$DEST/bin/share"
while IFS= read -r file; do
  case "$file" in
    migrations/UPGRADE.md | migrations/api-diff.txt | skill/.version | skill/SKILL.md | skill/pkg.sig | skill/std.sig) continue ;;
    guide/*) from="docs/guide/${file#guide/}" ;;
    migrations/*) from="releases/migrations/${file#migrations/}" ;;
    skill/*) from="skills/blood/${file#skill/}" ;;
    *) from="" ;;
  esac
  cmp "$B/src/$from" "$DEST/bin/share/$file" \
    || { echo "wasi-blood: the release's share/$file isn't in Blood $VERSION's source" >&2; exit 1; }
done < <(cd "$DEST/bin/share" && find . -type f | sed 's|^\./||' | LC_ALL=C sort)

if LC_ALL=C grep -rlaF -e "$WORK" -e "$HOME" -e "$ROOT" "$DEST/bin"; then
  echo "homescoop: a path of the build machine is in the files above" >&2
  exit 1
fi

cp "$B/src/LICENSE" "$DEST/LICENSE"
homescoop_notices_begin "blood.wasm and the standard library in bin/std-store are Blood $VERSION (MIT; see LICENSE) with homescoop's changes (packages/wasi-blood/src). The guide, the migrations and the skill in bin/share are Blood's own, unchanged from its release (MIT; see LICENSE). bin/program.o, which blood links into every program it builds, contains parts of wasi-libc and compiler-rt."
homescoop_notice "Works in Blood (its own THIRD-PARTY-NOTICES.md; MIT and other licences)" "$B/src/THIRD-PARTY-NOTICES.md" -
homescoop_notice "Unicode data in Blood (Unicode-3.0)" "$B/src/UNICODE-LICENSE.txt" -
WASI_LIBC="https://raw.githubusercontent.com/WebAssembly/wasi-libc/$SDK_TAG"
homescoop_notice "wasi-libc ($SDK_TAG; Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT)" \
  "$WASI_LIBC/LICENSE" 2711a8b5a5cdfef0e639f96c1aca12ae23d7d64a02d0507f1bdf14d2b27bbc3a \
  "$WASI_LIBC/LICENSE-MIT" 23f18e03dc49df91622fe2a76176497404e46ced8a715d9d2b67a7446571cca3 \
  "$WASI_LIBC/LICENSE-APACHE" a60eea817514531668d7e00765731449fe14d059d3249e0bc93b36de45f759f2 \
  "$WASI_LIBC/LICENSE-APACHE-LLVM" 268872b9816f90fd8e85db5a28d33f8150ebb8dd016653fb39ef1f94f2686bc5
homescoop_notice "musl libc (wasi-libc's libc-top-half; MIT)" \
  "$WASI_LIBC/libc-top-half/musl/COPYRIGHT" b870108ec5e7790e9f9919064f1b9421d62d5f9b0e6c230c6adf7ea2da62e97b
homescoop_notice "cloudlibc (wasi-libc's libc-bottom-half; BSD-2-Clause)" \
  "$WASI_LIBC/libc-bottom-half/cloudlibc/LICENSE" c8b789cf5a746611e6300a0cc7750dbf92b61912a709d04e639245f7290656d0
LLVM_COMMIT="$(sed -n 's/^llvm: //p' "$WASI_SDK_PATH/VERSION")"
homescoop_notice "compiler-rt ($SDK_TAG; Apache-2.0 WITH LLVM-exception)" \
  "https://raw.githubusercontent.com/llvm/llvm-project/$LLVM_COMMIT/compiler-rt/LICENSE.TXT" 1a8f1058753f1ba890de984e48f0242a3a5c29a6a8f2ed9fd813f36985387e8d
homescoop_notice "homescoop: the layer below Blood's standard library (packages/wasi-blood/src) and wasi-libc path lookup (scripts/wasi-libc-paths.c), Apache-2.0" "$ROOT/LICENSE" -
(cd "$DEST/bin" && shasum -a 256 blood.wasm program.o)
echo "OK wasi-blood $VERSION (blood)"
