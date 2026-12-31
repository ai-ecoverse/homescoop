#!/usr/bin/env bash
set -euo pipefail
USAGE="usage: wasi-libc-paths.sh <wasi-sdk dir> <target> <libc.a> <wasi-sdk-N | rust-X.Y.Z> <out dir> [--for-programs]"
SDK="${1:?$USAGE}"
TARGET="${2:?$USAGE}"
IN="${3:?$USAGE}"
LIBC="${4:?$USAGE}"
DEST="${5:?$USAGE}"
DEFINES=()
case "${6:-}" in
  "") ;;
  --for-programs) DEFINES=(-DWASI_LIBC_PATHS_FOR_PROGRAMS) ;;
  *) echo "$USAGE" >&2; exit 2 ;;
esac
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
fail () { echo "wasi-libc-paths: FAIL $*" >&2; exit 1; }

if [[ "$LIBC" == rust-* ]]; then
  LIBC="$(node "$HERE/check-rust-wasi-sdk.mjs" "${LIBC#rust-}" --print)"
fi
case "$LIBC" in
  wasi-sdk-33 | wasi-sdk-34) POSIX_SHA=6836d1f4872b5cd6da32520290ab95a2620cba01e56a4021c1bdd01464b86437 ;;
  wasi-sdk-35) POSIX_SHA=e764e2378046a7151090579d4a1a304d7169b49cc295e6b3858d594a39af7957 ;;
  *) fail "no sha256 pin for $LIBC's libc-bottom-half/sources/posix.c" ;;
esac

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
FILE=libc-bottom-half/sources/posix.c
fetch () { curl -fsSL --retry 5 --retry-all-errors --retry-delay 2 "$1"; }
pinned () { echo "$POSIX_SHA  $TMP/posix.c" | shasum -a 256 -c - >&2; }
if ! { fetch "https://raw.githubusercontent.com/WebAssembly/wasi-libc/$LIBC/$FILE" > "$TMP/posix.c" && pinned; }; then
  echo "== wasi-libc-paths: posix.c from $LIBC's source archive" >&2
  { fetch "https://codeload.github.com/WebAssembly/wasi-libc/tar.gz/refs/tags/$LIBC" | tar -xzOf - "wasi-libc-$LIBC/$FILE" > "$TMP/posix.c" && pinned; } \
    || fail "no posix.c for $LIBC with sha256 $POSIX_SHA"
fi
perl -0777 -i -pe '
  $n = s/(find a preopen for it[;,] fail as if we can.t find the path\.\n(?:[^\n]*\{\n)?) *errno = ENOENT;\n/$1/g;
  END { $n == 24 or die "wasi-libc-paths: FAIL posix.c turns a missing preopen into ENOENT in ".($n || 0)." places, not 24\n" }' "$TMP/posix.c"

mkdir -p "$TMP/include/wasi"
echo '#define WASILIBC_LOG_UNSUPPORTED(name)' > "$TMP/include/wasi/report-error.h"
FLAGS=(-O2 -Wall -Werror -ffunction-sections -fdata-sections "--target=$TARGET" "--sysroot=$SDK/share/wasi-sysroot"
  -idirafter "$TMP/include" "-ffile-prefix-map=$HERE=/homescoop" "-ffile-prefix-map=$TMP=/wasi-libc" "-ffile-prefix-map=$SDK=/wasi-sdk")
[[ "$TARGET" != *-threads ]] || FLAGS+=(-pthread)
"$SDK/bin/clang" "${FLAGS[@]}" ${DEFINES[@]+"${DEFINES[@]}"} -Wextra -c "$HERE/wasi-libc-paths.c" -o "$TMP/wasi-libc-paths.o"
"$SDK/bin/clang" "${FLAGS[@]}" -c "$TMP/posix.c" -o "$TMP/posix.o"

MEMBERS=()
for stem in preopens getcwd chdir posix; do
  found="$("$SDK/bin/llvm-ar" t "$IN" | grep -E "^$stem\.(c\.obj|c\.o|o)$" || true)"
  [[ -n "$found" && "$found" != *$'\n'* ]] || fail "$IN has not exactly one $stem member: ${found:-none}"
  MEMBERS+=("$found")
done
symbols () { "$SDK/bin/llvm-nm" --extern-only "$@" 2>/dev/null | awk 'NF && !/:$/ {print $NF}' | sort -u; }
PRIVATE='^__wasilibc_cwd(_lock|_unlock|_mallocd)?$'
mkdir "$TMP/old"
(cd "$TMP/old" && "$SDK/bin/llvm-ar" x "$IN" "${MEMBERS[@]}")
symbols --defined-only "$TMP/old"/* | grep -vE "$PRIVATE" > "$TMP/want"
symbols --defined-only "$TMP/wasi-libc-paths.o" "$TMP/posix.o" > "$TMP/have"
missing="$(comm -23 "$TMP/want" "$TMP/have" | tr '\n' ' ')"
[[ -z "$missing" ]] || fail "$IN also defines $missing"

cp "$IN" "$TMP/libc.a"
chmod u+w "$TMP/libc.a"
"$SDK/bin/llvm-ar" dD "$TMP/libc.a" "${MEMBERS[@]}"
"$SDK/bin/llvm-ar" rsD "$TMP/libc.a" "$TMP/wasi-libc-paths.o" "$TMP/posix.o"
left="$(symbols --undefined-only "$TMP/libc.a" | grep -E "$PRIVATE" | tr '\n' ' ' || true)"
[[ -z "$left" ]] || fail "another member of $IN uses $left"

mkdir -p "$DEST"
mv "$TMP/libc.a" "$DEST/libc.a"
echo "wasi-libc-paths: PASS $TARGET $LIBC $(shasum -a 256 "$DEST/libc.a" | cut -c1-64) → $DEST/libc.a"
