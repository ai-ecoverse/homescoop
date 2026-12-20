#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
"$ROOT/scripts/build-wasip1-go-command.sh" wasi-okf
export HOMESCOOP_ROOT="$ROOT"
source "$ROOT/scripts/build-common.sh"
homescoop_load_recipe wasi-okf
HOMESCOOP_NOTICES="$HOMESCOOP_PKG/package/THIRD-PARTY-NOTICES.md"
mkdir -p "$WORK/notices"
YAML="$(grep -m1 '^## go\.yaml\.in/yaml/v4 ' "$HOMESCOOP_NOTICES" | cut -d' ' -f2- || true)"
if [[ -z "$YAML" ]] || ! grep -q 'ported to Go from C files of libyaml' "$HOMESCOOP_NOTICES"; then
  echo "homescoop: okf.wasm no longer links go.yaml.in/yaml/v4 with its libyaml NOTICE; revisit the MIT notice in build.sh" >&2
  exit 1
fi
homescoop_notice "$YAML: MIT licence of the libyaml-derived files its NOTICE names (go-yaml v3's LICENSE)" \
  "https://raw.githubusercontent.com/yaml/go-yaml/f6f7691b1fdeb513f56608cd2c32c51f8194bf51/LICENSE" d18f6323b71b0b768bb5e9616e36da390fbd39369a81807cca352de4e4e6aa0b
echo "OK wasi-okf $VERSION notices ($YAML, MIT)"
