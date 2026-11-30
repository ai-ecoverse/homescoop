#!/usr/bin/env bash
# unkernel build.sh: the npm tarball unkernel@<version>, checked against the
# recipe's sha256 and npm's sha512 integrity, unpacked into package/ (dist/
# and the licences, unchanged), plus distros.json from the GitHub release of
# the same version. Nothing compiles. Needs node, curl, openssl and shasum.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="${HOMESCOOP_ROOT:-$(cd "$HERE/../.." && pwd)}"
export HOMESCOOP_ROOT="$ROOT"
# shellcheck source=../../scripts/build-common.sh
source "$ROOT/scripts/build-common.sh"
homescoop_load_recipe unkernel
homescoop_load_recipe unkernel --source distros

TB="$WORK/unkernel-$VERSION.tgz"
JSON="$WORK/unkernel-$VERSION-distros.json"
homescoop_fetch "$SRC_URL" "$SRC_SHA" "$TB"
homescoop_fetch "$DISTROS_URL" "$DISTROS_SHA" "$JSON"

want="$(node "$ROOT/scripts/read-recipe.mjs" unkernel --field source.integrity)"
got="sha512-$(openssl dgst -sha512 -binary "$TB" | openssl base64 -A)"
[[ "$got" == "$want" ]] || { echo "unkernel: $TB is $got, npm's integrity is $want" >&2; exit 1; }
echo "== unkernel: $got (npm dist.integrity)"

SRC="$WORK/unkernel-$VERSION"
rm -rf "$SRC"
mkdir -p "$SRC"
tar -xzf "$TB" -C "$SRC"

node - "$SRC/package/package.json" "$HERE/package/package.json" "$JSON" "$VERSION" <<'JS'
const { readFileSync } = require('node:fs');
const [up, ours, distros, version] = process.argv.slice(2).map((p, i) => (i < 3 ? JSON.parse(readFileSync(p, 'utf8')) : p));
const fail = (m) => { console.error(`unkernel: ${m}`); process.exit(1); };
if (up.name !== 'unkernel' || up.version !== version) fail(`the tarball is ${up.name}@${up.version}, not unkernel@${version}`);
if (up.license !== ours.license) fail(`upstream's license is ${up.license}, package.json says ${ours.license}`);
const { './distros.json': added, ...exports } = ours.exports;
if (added !== './distros.json') fail('package.json exports ./distros.json');
if (JSON.stringify(exports) !== JSON.stringify(up.exports)) fail(`package.json exports differ from upstream's: ${JSON.stringify(up.exports)}`);
if (ours.types !== up.types) fail(`types is ${ours.types}, upstream's ${up.types}`);
const want = { abi: distros.abi, base: distros.base, release: `v${version}` };
if (JSON.stringify(ours.slicc?.unkernel) !== JSON.stringify(want)) fail(`slicc.unkernel is ${JSON.stringify(ours.slicc?.unkernel)}, distros.json says ${JSON.stringify(want)}`);
for (const d of distros.distros) if (!/^[a-z0-9]+$/.test(d.name) || d.file !== `${d.name}.erofs` || !/^[0-9a-f]{64}$/.test(d.sha256)) fail(`distros.json entry ${JSON.stringify(d)}`);
console.log(`== unkernel: abi ${distros.abi}, ${distros.base}, distros ${distros.distros.map((d) => d.image).join(', ')}`);
JS

rm -rf "$HERE/package/dist"
cp -R "$SRC/package/dist" "$HERE/package/dist"
for f in LICENSE LICENSE-MIT THIRD-PARTY.md; do
  cp "$SRC/package/$f" "$HERE/package/$f"
done
cp "$JSON" "$HERE/package/distros.json"
chmod 644 "$HERE/package/distros.json" "$HERE/package/LICENSE" "$HERE/package/LICENSE-MIT" "$HERE/package/THIRD-PARTY.md"
test -s "$HERE/package/dist/unkernel.wasm" && test -s "$HERE/package/dist/web.mjs" && test -s "$HERE/package/dist/node.mjs"
homescoop_assert_no_package_links "$HERE/package"
echo "== unkernel $VERSION: dist/ $(find "$HERE/package/dist" -type f | wc -l | tr -d ' ') files, $(find "$HERE/package/dist" -type f -exec cat {} + | wc -c | tr -d ' ') bytes"
