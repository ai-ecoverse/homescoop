#!/usr/bin/env bash
set -euo pipefail
ROOT="${HOMESCOOP_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}"
export HOMESCOOP_ROOT="$ROOT"
source "$ROOT/scripts/build-common.sh"
homescoop_load_recipe wasix-python-dev

PKGDIR="$HOMESCOOP_PKG/package"
field() { node "$ROOT/scripts/read-recipe.mjs" "$1" --field "$2"; }
for f in version source.url source.sha256; do
  if [[ "$(field wasix-python-dev "$f")" != "$(field wasix-python "$f")" ]]; then
    echo "homescoop wasix-python-dev: recipe.yaml $f is '$(field wasix-python-dev "$f")', packages/wasix-python's '$(field wasix-python "$f")'; bump them together" >&2
    exit 1
  fi
done
DEV_VERSION="$(node -p 'require(process.argv[1]).version' "$PKGDIR/package.json")"
PY_VERSION="$(node -p 'require(process.argv[1]).version' "$ROOT/packages/wasix-python/package/package.json")"
if [[ "$DEV_VERSION" != "$PY_VERSION" ]]; then
  echo "homescoop wasix-python-dev: packages/wasix-python is $PY_VERSION, wasix-python-dev $DEV_VERSION; bump them together" >&2
  exit 1
fi

rm -rf "${PKGDIR:?}/include" "${PKGDIR:?}/lib" "${PKGDIR:?}/THIRD-PARTY-NOTICES.md"
WASIX_PYTHON_DEV="$PKGDIR" bash "$ROOT/packages/wasix-python/build.sh"
PYV="${VERSION%.*}"
for f in "include/python$PYV/Python.h" "include/python$PYV/pyconfig.h" "lib/libpython$PYV.a" "lib/pkgconfig/python-$PYV.pc" "lib/pkgconfig/python-$PYV-embed.pc" LICENSE THIRD-PARTY-NOTICES.md; do
  test -s "$PKGDIR/$f" || { echo "homescoop wasix-python-dev: packages/wasix-python/build.sh left no $f" >&2; exit 1; }
done
echo "== wasix-python-dev: staged $DEV_VERSION → $PKGDIR ($(find "$PKGDIR/include" "$PKGDIR/lib" -type f | wc -l | tr -d ' ') files)"
