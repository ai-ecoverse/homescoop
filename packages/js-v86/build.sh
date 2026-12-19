#!/usr/bin/env bash
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="${HOMESCOOP_ROOT:-$(cd "$HERE/../.." && pwd)}"
export HOMESCOOP_ROOT="$ROOT"
source "$ROOT/scripts/build-common.sh"
homescoop_load_recipe js-v86
homescoop_load_recipe js-v86 --source upstream
homescoop_load_recipe js-v86 --source seabios
homescoop_load_recipe js-v86 --source zstd
homescoop_load_recipe js-v86 --source esbuild
field() { node "$ROOT/scripts/read-recipe.mjs" js-v86 --field "$1"; }
COMMIT="$(field sources.upstream.commit)"
PKG_VERSION="$(node -p 'require(process.argv[1]).version' "$HERE/package/package.json")"

homescoop_fetch "$SRC_URL" "$SRC_SHA" "$WORK/js-v86-npm-$VERSION.tgz"
want="$(field source.integrity)"
got="sha512-$(openssl dgst -sha512 -binary "$WORK/js-v86-npm-$VERSION.tgz" | openssl base64 -A)"
[[ "$got" == "$want" ]] || { echo "js-v86: the npm tarball is $got, npm's integrity is $want" >&2; exit 1; }
homescoop_fetch "$UPSTREAM_SRC_URL" "$UPSTREAM_SRC_SHA" "$WORK/js-v86-upstream-$COMMIT.tgz"
homescoop_fetch "$SEABIOS_SRC_URL" "$SEABIOS_SRC_SHA" "$WORK/seabios-$SEABIOS_VERSION.tar.gz"
homescoop_fetch "$ZSTD_SRC_URL" "$ZSTD_SRC_SHA" "$WORK/js-v86-zstd-$ZSTD_VERSION-LICENSE"
homescoop_fetch "$ESBUILD_SRC_URL" "$ESBUILD_SRC_SHA" "$WORK/js-v86-esbuild-$ESBUILD_VERSION.tgz"
for t in "npm-$VERSION" "upstream-$COMMIT" "esbuild-$ESBUILD_VERSION"; do
  rm -rf "$WORK/js-v86-$t"
  mkdir -p "$WORK/js-v86-$t"
  tar -xzf "$WORK/js-v86-$t.tgz" -C "$WORK/js-v86-$t"
done
NPM="$WORK/js-v86-npm-$VERSION/package"
UPSTREAM="$WORK/js-v86-upstream-$COMMIT/v86-$COMMIT"
ESBUILD="$WORK/js-v86-esbuild-$ESBUILD_VERSION/package"
SEABIOS="$WORK/js-v86-seabios-$SEABIOS_VERSION"
rm -rf "$SEABIOS"
mkdir -p "$SEABIOS"
tar -xzf "$WORK/seabios-$SEABIOS_VERSION.tar.gz" -C "$SEABIOS"

node - "$NPM/package.json" "$VERSION" "$COMMIT" <<'JS'
const { readFileSync } = require('node:fs');
const [file, version, commit] = process.argv.slice(2);
const npm = JSON.parse(readFileSync(file, 'utf8'));
const fail = (m) => { console.error(`js-v86: ${m}`); process.exit(1); };
const m = /^(\d+\.\d+\.\d+)\+g([0-9a-f]{7,40})$/.exec(npm.version);
if (npm.name !== 'v86' || !m || m[1] !== version) fail(`the npm tarball is ${npm.name}@${npm.version}, not v86@${version}+g<commit>`);
if (!commit.startsWith(m[2])) fail(`v86@${npm.version} was built from ${m[2]}, sources.upstream.commit is ${commit}: pin the commit the npm version names`);
if (npm.license !== 'BSD-2-Clause') fail(`upstream's licence is ${npm.license}`);
if (npm.dependencies && Object.keys(npm.dependencies).length) fail(`dependencies ${JSON.stringify(npm.dependencies)}`);
JS
cmp -s "$NPM/LICENSE" "$UPSTREAM/LICENSE" || { echo "js-v86: npm's LICENSE differs from the commit's" >&2; exit 1; }
for f in seabios.bin vgabios.bin; do
  pin="$(field "build.${f%.bin}_sha256")"
  echo "$pin  $UPSTREAM/bios/$f" | shasum -a 256 -c - >/dev/null || { echo "js-v86: bios/$f at $COMMIT is not the pinned $pin" >&2; exit 1; }
done
LC_ALL=C grep -aq "rel-$SEABIOS_VERSION-" "$UPSTREAM/bios/seabios.bin" || { echo "js-v86: bios/seabios.bin does not say SeaBIOS rel-$SEABIOS_VERSION" >&2; exit 1; }
LC_ALL=C grep -aq "SeaBIOS VBE" "$UPSTREAM/bios/vgabios.bin" || { echo "js-v86: bios/vgabios.bin is not SeaBIOS's VGA BIOS" >&2; exit 1; }
grep -q "git checkout rel-$SEABIOS_VERSION)" "$UPSTREAM/bios/fetch-and-build-seabios.sh" || { echo "js-v86: v86's fetch-and-build-seabios.sh does not build rel-$SEABIOS_VERSION" >&2; exit 1; }
test -s "$SEABIOS/seabios-$SEABIOS_VERSION/COPYING" && test -s "$SEABIOS/seabios-$SEABIOS_VERSION/COPYING.LESSER"

DEST="$HERE/package"
rm -rf "$DEST/bin" "$DEST/dist" "$DEST/THIRD-PARTY-NOTICES.md"
mkdir -p "$DEST/bin" "$DEST/dist/bios"
node - "$NPM/build" "$DEST/dist" v86.wasm v86-fallback.wasm <<'JS'
const { readFileSync, writeFileSync } = require('node:fs');
const [from, to, ...names] = process.argv.slice(2);
for (const name of names) {
  const b = readFileSync(`${from}/${name}`);
  const keep = [b.subarray(0, 8)];
  let o = 8;
  let dropped = 0;
  const leb = () => {
    let r = 0;
    let s = 0;
    let x;
    do {
      x = b[o++];
      r += (x & 127) * 2 ** s;
      s += 7;
    } while (x & 128);
    return r;
  };
  while (o < b.length) {
    const start = o;
    const id = b[o++];
    const size = leb();
    const body = o;
    o = body + size;
    if (id === 0) {
      const at = o;
      o = body;
      const len = leb();
      const section = b.subarray(o, o + len).toString('utf8');
      o = at;
      if (section.startsWith('.debug_')) {
        dropped += o - start;
        continue;
      }
    }
    keep.push(b.subarray(start, o));
  }
  const out = Buffer.concat(keep);
  new WebAssembly.Module(out);
  writeFileSync(`${to}/${name}`, out);
  console.log(`== js-v86: ${name}: dropped ${dropped} bytes of DWARF (.debug_* sections), ${out.length} bytes`);
}
JS
cp "$UPSTREAM/bios/seabios.bin" "$UPSTREAM/bios/vgabios.bin" "$UPSTREAM/bios/seabios.config" "$UPSTREAM/bios/fetch-and-build-seabios.sh" "$DEST/dist/bios/"
cp "$WORK/seabios-$SEABIOS_VERSION.tar.gz" "$DEST/dist/bios/seabios-$SEABIOS_VERSION.tar.gz"

BUILD="$WORK/js-v86-build"
rm -rf "$BUILD"
mkdir -p "$BUILD/node_modules"
cp -R "$NPM" "$BUILD/node_modules/v86"
cp "$HERE/src/v86.mjs" "$BUILD/"
node -e '
const [out, v86, commit, pkg, seabios] = process.argv.slice(1);
const engine = { v86, commit: `copy/v86@${commit.slice(0, 8)}`, package: pkg, seabios, wasm: "dist/v86.wasm", fallback: "dist/v86-fallback.wasm", bios: "dist/bios/seabios.bin", vgabios: "dist/bios/vgabios.bin" };
require("fs").writeFileSync(out, JSON.stringify(engine, null, 2) + "\n");
' "$BUILD/engine.json" "$VERSION" "$COMMIT" "$PKG_VERSION" "$SEABIOS_VERSION"
EXTERNAL=()
for m in crypto node:crypto fs node:fs/promises perf_hooks node:perf_hooks ws; do EXTERNAL+=("--external:$m"); done
(cd "$BUILD" && node "$ESBUILD/bin/esbuild" v86.mjs --bundle --format=esm --platform=browser --target=es2024 --charset=utf8 \
  "${EXTERNAL[@]}" --log-level=warning --outfile="$DEST/bin/v86.mjs")
node --check "$DEST/bin/v86.mjs"
chmod 644 "$DEST/bin/v86.mjs"
find "$DEST/dist" -type f -exec chmod 644 {} +

homescoop_stage_license "$NPM/LICENSE"
LIC="$WORK/js-v86-licences"
rm -rf "$LIC"
mkdir -p "$LIC"
awk '{ sub(/\r$/, "") } NR == 1 { next } /^\/\*=+$/ && !s { s = 1; next } s && /^=+\*\/$/ { exit } s { print }' "$UPSTREAM/lib/softfloat/softfloat.c" >"$LIC/SoftFloat-3e"
grep -q 'Release 3e, by John R. Hauser' "$LIC/SoftFloat-3e" && grep -q 'Neither the name of the University' "$LIC/SoftFloat-3e" || { echo "js-v86: SoftFloat's licence was not found in lib/softfloat/softfloat.c" >&2; exit 1; }
grep -q 'licensed under both the BSD-style license' "$UPSTREAM/lib/zstd/zstddeclib.c" || { echo "js-v86: lib/zstd/zstddeclib.c no longer says BSD or GPLv2" >&2; exit 1; }
zv="$(awk '/^#define ZSTD_VERSION_(MAJOR|MINOR|RELEASE) /{ printf "%s%s", sep, $3; sep = "." }' "$UPSTREAM/lib/zstd/zstddeclib.c")"
[[ "$zv" == "$ZSTD_VERSION" ]] || { echo "js-v86: lib/zstd/zstddeclib.c is zstd $zv, sources.zstd is $ZSTD_VERSION" >&2; exit 1; }
homescoop_notices_begin "@ai-ecoverse/js-v86 bundles v86 $VERSION (copy/v86 at $COMMIT; BSD-2-Clause, LICENSE) with the code below."
homescoop_notice "v86: the floppy controller ported from QEMU (MIT, LICENSE.MIT)" "$UPSTREAM/LICENSE.MIT" -
homescoop_notice "Berkeley SoftFloat 3e (BSD-3-Clause), compiled into dist/v86.wasm (v86's lib/softfloat/softfloat.c)" "$LIC/SoftFloat-3e" -
homescoop_notice "zstd $ZSTD_VERSION decompressor (BSD-3-Clause OR GPL-2.0-only), compiled into dist/v86.wasm (v86's lib/zstd/zstddeclib.c); this package takes it under BSD-3-Clause" "$WORK/js-v86-zstd-$ZSTD_VERSION-LICENSE" -
homescoop_notice "SeaBIOS $SEABIOS_VERSION (LGPL-3.0-only): dist/bios/seabios.bin and dist/bios/vgabios.bin" \
  "$SEABIOS/seabios-$SEABIOS_VERSION/COPYING.LESSER" - \
  "$SEABIOS/seabios-$SEABIOS_VERSION/COPYING" -
cat >>"$HOMESCOOP_NOTICES" <<EOF

dist/bios/seabios.bin and dist/bios/vgabios.bin are v86's builds of SeaBIOS
rel-$SEABIOS_VERSION (copy/v86 at $COMMIT, bios/): v86 built them with
dist/bios/fetch-and-build-seabios.sh and dist/bios/seabios.config. Their
corresponding source is dist/bios/seabios-$SEABIOS_VERSION.tar.gz, SeaBIOS
$SEABIOS_VERSION from https://www.seabios.org/downloads/ (sha256
$SEABIOS_SRC_SHA).
EOF
homescoop_assert_no_package_links "$DEST"
echo "== js-v86 $PKG_VERSION: bin/v86.mjs $(wc -c <"$DEST/bin/v86.mjs" | tr -d ' ') bytes"
