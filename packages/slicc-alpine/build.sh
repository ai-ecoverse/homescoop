#!/usr/bin/env bash
# slicc-alpine build.sh: unkernel's alpine.erofs, checked, into package/rootfs/
# (scripts/unkernel-rootfs.sh). Nothing compiles but the pinned erofs-utils.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="${HOMESCOOP_ROOT:-$(cd "$HERE/../.." && pwd)}"
export HOMESCOOP_ROOT="$ROOT"
bash "$ROOT/scripts/unkernel-rootfs.sh" slicc-alpine alpine
