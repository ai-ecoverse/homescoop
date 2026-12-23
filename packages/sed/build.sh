#!/usr/bin/env bash
set -euo pipefail
ROOT="${HOMESCOOP_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}"
export HOMESCOOP_ROOT="$ROOT"
# shellcheck source=../../scripts/build-common.sh
source "$ROOT/scripts/build-common.sh"
homescoop_load_recipe sed
source "$ROOT/scripts/emscripten-6-env.sh" sed "$WORK/sed-em"
# shellcheck source=../../scripts/build-gnu-cli.sh
source "$ROOT/scripts/build-gnu-cli.sh"
for check in musl-qsort stack-first; do
  node "$ROOT/scripts/gate.mjs" "$check" -- node "$ROOT/scripts/$check.mjs" "$HOMESCOOP_PKG/package/bin/sed.wasm"
done
