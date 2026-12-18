#!/usr/bin/env bash
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="${HOMESCOOP_ROOT:-$(cd "$HERE/../.." && pwd)}"
export HOMESCOOP_ROOT="$ROOT"
source "$ROOT/scripts/build-common.sh"
homescoop_load_recipe js-vpod
homescoop_load_recipe js-vpod --source upstream
homescoop_load_recipe js-vpod --source wheel
homescoop_load_recipe js-vpod --source esbuild
homescoop_load_recipe js-vpod --source shim
homescoop_load_recipe js-vpod --source jco
field() { node "$ROOT/scripts/read-recipe.mjs" js-vpod --field "$1"; }
TIER="$(field build.engine)"
ENGINE_RUST="$(field build.engine_rust)"
RUST="$(field toolchain.rust)"
PKG_VERSION="$(node -p 'require(process.argv[1]).version' "$HERE/package/package.json")"

fetch_unpack() {
  local url="$1" sha="$2" name="$3" dir="$WORK/js-vpod-$3"
  homescoop_fetch "$url" "$sha" "$WORK/js-vpod-$name.tgz" >&2
  rm -rf "$dir"
  mkdir -p "$dir"
  tar -xzf "$WORK/js-vpod-$name.tgz" -C "$dir"
  printf '%s\n' "$dir"
}

NPM="$(fetch_unpack "$SRC_URL" "$SRC_SHA" "npm-$VERSION")/package"
want="$(field source.integrity)"
got="sha512-$(openssl dgst -sha512 -binary "$WORK/js-vpod-npm-$VERSION.tgz" | openssl base64 -A)"
[[ "$got" == "$want" ]] || { echo "js-vpod: the npm tarball is $got, npm's integrity is $want" >&2; exit 1; }
ESBUILD="$(fetch_unpack "$ESBUILD_SRC_URL" "$ESBUILD_SRC_SHA" "esbuild-$ESBUILD_VERSION")/package"
SHIM="$(fetch_unpack "$SHIM_SRC_URL" "$SHIM_SRC_SHA" "shim-$SHIM_VERSION")/package"
JCO="$(fetch_unpack "$JCO_SRC_URL" "$JCO_SRC_SHA" "jco-$JCO_VERSION")/package"
UPSTREAM="$(fetch_unpack "$UPSTREAM_SRC_URL" "$UPSTREAM_SRC_SHA" "upstream-$VERSION")/vpod-$(field sources.upstream.commit)"

node - "$NPM/package.json" "$UPSTREAM/sdks/typescript/package-lock.json" "$VERSION" "$SHIM_VERSION" "$JCO_VERSION" <<'JS'
const { readFileSync } = require('node:fs');
const [npm, lock] = process.argv.slice(2, 4).map((p) => JSON.parse(readFileSync(p, 'utf8')));
const [version, shim, jco] = process.argv.slice(4);
const fail = (m) => { console.error(`js-vpod: ${m}`); process.exit(1); };
if (npm.name !== '@capsule-run/vpod' || npm.version !== version) fail(`the npm tarball is ${npm.name}@${npm.version}`);
if (npm.license !== 'Apache-2.0') fail(`upstream's licence is ${npm.license}`);
if (JSON.stringify(npm.dependencies) !== JSON.stringify({ '@bytecodealliance/preview2-shim': '^0.19.0' })) fail(`dependencies ${JSON.stringify(npm.dependencies)}`);
const locked = (n) => lock.packages[`node_modules/${n}`]?.version;
if (locked('@bytecodealliance/preview2-shim') !== shim) fail(`upstream's lock bundles preview2-shim ${locked('@bytecodealliance/preview2-shim')}, the recipe pins ${shim}`);
if (locked('@bytecodealliance/jco') !== jco) fail(`upstream's lock generates the glue with jco ${locked('@bytecodealliance/jco')}, the recipe pins ${jco}`);
JS

GLUE_INTERFACE="$(node -e '
const m = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
const info = require("fs").readFileSync(process.argv[2], "utf8");
const built = /engineInterface: "([^"]+)"/.exec(info)?.[1];
if (!m.engineInterface || m.engineInterface !== built) { console.error(`js-vpod: dist/component/manifest.json says ${m.engineInterface}, the SDK was built for ${built}`); process.exit(1); }
console.log(m.engineInterface);
' "$NPM/dist/component/manifest.json" "$(grep -l 'define_VPOD_BUILD_INFO_default = {' "$NPM"/dist/chunk-*.js)")"

DEST="$HERE/package"
rm -rf "$DEST/bin" "$DEST/dist" "$DEST/THIRD-PARTY-NOTICES.md"
mkdir -p "$DEST/bin" "$DEST/dist/component"
cp "$NPM/dist/component/vpod.js" "$DEST/dist/component/vpod.js"
case "$TIER" in
  base)
    WHEEL="$WORK/js-vpod-wheel-$VERSION"
    homescoop_fetch "$WHEEL_SRC_URL" "$WHEEL_SRC_SHA" "$WORK/js-vpod-$VERSION.whl"
    rm -rf "$WHEEL"
    mkdir -p "$WHEEL"
    unzip -q "$WORK/js-vpod-$VERSION.whl" 'vpod/vpod_wasi_lib.wasm' 'vpod/_engine_interface.py' -d "$WHEEL"
    ENGINE_INTERFACE="$(python3 "$WHEEL/vpod/_engine_interface.py" "$WHEEL/vpod/vpod_wasi_lib.wasm" | cut -d' ' -f1)"
    mkdir -p "$DEST/dist/engine"
    cp "$WHEEL/vpod/vpod_wasi_lib.wasm" "$DEST/dist/engine/vpod_wasi_lib.wasm"
    ENGINE_FILES='{"component":"dist/engine/vpod_wasi_lib.wasm"}'
    ;;
  aot)
    echo "js-vpod: build.engine aot needs the notices and the corresponding source of the guest code it was translated from; not built yet" >&2
    exit 1
    ;;
  *)
    echo "js-vpod: build.engine is '$TIER' (base or aot)" >&2
    exit 1
    ;;
esac
[[ "$ENGINE_INTERFACE" == "$GLUE_INTERFACE" ]] || { echo "js-vpod: the $TIER engine's interface is $ENGINE_INTERFACE, npm's glue was built for $GLUE_INTERFACE" >&2; exit 1; }
echo "== js-vpod: $TIER engine, interface $ENGINE_INTERFACE"

BUILD="$WORK/js-vpod-build"
rm -rf "$BUILD"
mkdir -p "$BUILD/node_modules/@capsule-run"
cp -R "$NPM" "$BUILD/node_modules/@capsule-run/vpod"
cp "$HERE/src/vpod.mjs" "$HERE/src/snapshots.json" "$BUILD/"
node -e '
const [out, files, vpod, pkg, tier, iface] = process.argv.slice(1);
const engine = { vpod, package: pkg, tier, interface: iface, glue: "dist/component/vpod.js", ...JSON.parse(files) };
require("fs").writeFileSync(out, JSON.stringify(engine, null, 2) + "\n");
' "$BUILD/engine.json" "$ENGINE_FILES" "$VERSION" "$PKG_VERSION" "$TIER" "$ENGINE_INTERFACE"
(cd "$BUILD" && node "$ESBUILD/bin/esbuild" vpod.mjs --bundle --format=esm --platform=browser --conditions=browser \
  --target=es2024 --charset=utf8 --log-level=warning --outfile="$DEST/bin/vpod.mjs")
node --check "$DEST/bin/vpod.mjs"
chmod 644 "$DEST/bin/vpod.mjs" "$DEST/dist/component/vpod.js"
find "$DEST/dist" -type f -exec chmod 644 {} +

homescoop_stage_license "$UPSTREAM/LICENSE"
homescoop_notices_begin "@ai-ecoverse/js-vpod bundles @capsule-run/vpod $VERSION (Apache-2.0, LICENSE) with the code below."
eval "$(bash "$ROOT/scripts/install-rust.sh" "$RUST" "$WORK/rust-$RUST")"
export CARGO_HOME="$WORK/js-vpod-cargo"
homescoop_notice_rust "$UPSTREAM" wasm32-wasip2 "$ENGINE_RUST" --root wasi-component
homescoop_notice "@bytecodealliance/preview2-shim $SHIM_VERSION (Apache-2.0 WITH LLVM-exception), bundled in @capsule-run/vpod's dist" "$SHIM/LICENSE" -
homescoop_notice "@bytecodealliance/jco $JCO_VERSION (Apache-2.0 WITH LLVM-exception), whose runtime is in the generated glue dist/component/vpod.js" "$JCO/LICENSE" -
homescoop_assert_no_package_links "$DEST"
echo "== js-vpod $PKG_VERSION: bin/vpod.mjs $(wc -c <"$DEST/bin/vpod.mjs" | tr -d ' ') bytes, $TIER engine"
