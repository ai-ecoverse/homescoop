#!/usr/bin/env bash
set -euo pipefail
USAGE="usage: zig-wasi-libc-paths.sh <zig lib dir> [--for-programs]"
LIB="${1:?$USAGE}"
VARIANT=""
case "${2:-}" in
  "") ;;
  --for-programs) VARIANT=$'#define WASI_LIBC_PATHS_FOR_PROGRAMS\n' ;;
  *) echo "$USAGE" >&2; exit 2 ;;
esac
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SOURCES="$LIB/libc/wasi/libc-bottom-half/sources"
fail () { echo "zig-wasi-libc-paths: FAIL $*" >&2; exit 1; }

(cd "$SOURCES" && shasum -a 256 -c - >&2) <<'SUMS' || fail "the files in $SOURCES are not Zig 0.17.1's"
f6c0f4248810362eba4c2ceec10eddbd91d6edf94d6dcc9fbc108d5623232451  preopens.c
d484c3eaf0b6615398d0744aa1f7837877831092da659874eeb08c54aa88c6f4  getcwd.c
89e6e25f0ef763e862597718509882dbb21a015803a243e43edd5656594a5e2b  chdir.c
efd536b4d9909b29fc9ae0ef6d1cbbc8e0a6f736775eaa08b65f884002b3f619  posix.c
SUMS
perl -0777 -i -pe '
  $n = s/(find a preopen for it[;,] fail as if we can.t find the path\.\n(?:[^\n]*\{\n)?) *errno = ENOENT;\n/$1/g;
  END { $n == 24 or die "zig-wasi-libc-paths: FAIL posix.c turns a missing preopen into ENOENT in ".($n || 0)." places, not 24\n" }' "$SOURCES/posix.c"
{ printf '// homescoop: scripts/wasi-libc-paths.c, Apache-2.0\n%s' "$VARIANT"; cat "$HERE/wasi-libc-paths.c"; } > "$SOURCES/preopens.c"
for f in getcwd chdir; do
  printf '// homescoop: %s is in preopens.c.\n' "$f" > "$SOURCES/$f.c"
done
echo "zig-wasi-libc-paths: PASS ${2:-strict} $SOURCES"
