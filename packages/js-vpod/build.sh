#!/usr/bin/env bash
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="${HOMESCOOP_ROOT:-$(cd "$HERE/../.." && pwd)}"
export HOMESCOOP_ROOT="$ROOT"
source "$ROOT/scripts/build-common.sh"
homescoop_load_recipe js-vpod
homescoop_load_recipe js-vpod --source upstream
homescoop_load_recipe js-vpod --source gpl
homescoop_load_recipe js-vpod --source esbuild
homescoop_load_recipe js-vpod --source shim
homescoop_load_recipe js-vpod --source jco
field() { node "$ROOT/scripts/read-recipe.mjs" js-vpod --field "$1"; }
TIER="$(field build.engine)"
ENGINE_RUST="$(field build.engine_rust)"
RUST="$(field toolchain.rust)"
PKG_VERSION="$(node -p 'require(process.argv[1]).version' "$HERE/package/package.json")"
[[ "$TIER" == aot ]] || { echo "js-vpod: build.engine is '$TIER'; this recipe ships npm's aot engine" >&2; exit 1; }

unpack() {
  rm -rf "$WORK/js-vpod-$1"
  mkdir -p "$WORK/js-vpod-$1"
  tar -xzf "$WORK/js-vpod-$1.tgz" -C "$WORK/js-vpod-$1"
}

homescoop_fetch "$SRC_URL" "$SRC_SHA" "$WORK/js-vpod-npm-$VERSION.tgz"
want="$(field source.integrity)"
got="sha512-$(openssl dgst -sha512 -binary "$WORK/js-vpod-npm-$VERSION.tgz" | openssl base64 -A)"
[[ "$got" == "$want" ]] || { echo "js-vpod: the npm tarball is $got, npm's integrity is $want" >&2; exit 1; }
homescoop_fetch "$ESBUILD_SRC_URL" "$ESBUILD_SRC_SHA" "$WORK/js-vpod-esbuild-$ESBUILD_VERSION.tgz"
homescoop_fetch "$SHIM_SRC_URL" "$SHIM_SRC_SHA" "$WORK/js-vpod-shim-$SHIM_VERSION.tgz"
homescoop_fetch "$JCO_SRC_URL" "$JCO_SRC_SHA" "$WORK/js-vpod-jco-$JCO_VERSION.tgz"
homescoop_fetch "$UPSTREAM_SRC_URL" "$UPSTREAM_SRC_SHA" "$WORK/js-vpod-upstream-$VERSION.tgz"
for t in "npm-$VERSION" "esbuild-$ESBUILD_VERSION" "shim-$SHIM_VERSION" "jco-$JCO_VERSION" "upstream-$VERSION"; do unpack "$t"; done
NPM="$WORK/js-vpod-npm-$VERSION/package"
ESBUILD="$WORK/js-vpod-esbuild-$ESBUILD_VERSION/package"
SHIM="$WORK/js-vpod-shim-$SHIM_VERSION/package"
JCO="$WORK/js-vpod-jco-$JCO_VERSION/package"
UPSTREAM="$WORK/js-vpod-upstream-$VERSION/vpod-$(field sources.upstream.commit)"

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

DEST="$HERE/package"
rm -rf "$DEST/bin" "$DEST/dist" "$DEST/THIRD-PARTY-NOTICES.md"
mkdir -p "$DEST/bin" "$DEST/dist/component"
for f in vpod.js vpod.core.wasm vpod.core2.wasm vpod.core3.wasm vpod.core4.wasm manifest.json; do
  cp "$NPM/dist/component/$f" "$DEST/dist/component/$f"
done
ENGINE="$(node - "$DEST/dist/component" "$(grep -l 'define_VPOD_BUILD_INFO_default = {' "$NPM"/dist/chunk-*.js)" <<'JS'
const { readFileSync, existsSync } = require('node:fs');
const [dir, infoFile] = process.argv.slice(2);
const fail = (m) => { console.error(`js-vpod: ${m}`); process.exit(1); };
const m = JSON.parse(readFileSync(`${dir}/manifest.json`, 'utf8'));
const built = /engineInterface: "([^"]+)"/.exec(readFileSync(infoFile, 'utf8'))?.[1];
if (!m.engineInterface || m.engineInterface !== built) fail(`dist/component/manifest.json says ${m.engineInterface}, the SDK was built for ${built}`);
if (m.tier !== 'aot') fail(`dist/component is the ${m.tier} engine, not aot`);
const glue = readFileSync(`${dir}/vpod.js`, 'utf8');
const names = [...new Set(glue.match(/vpod\.core\d*\.wasm/g) ?? [])].sort();
if (names.join() !== 'vpod.core.wasm,vpod.core2.wasm,vpod.core3.wasm,vpod.core4.wasm') fail(`the glue loads ${names.join(', ')}`);
for (const n of names) if (!existsSync(`${dir}/${n}`)) fail(`no dist/component/${n}`);
const core = readFileSync(`${dir}/vpod.core.wasm`);
if (core.byteLength !== m.coreWasmBytes) fail(`vpod.core.wasm is ${core.byteLength} bytes, manifest.json says ${m.coreWasmBytes}`);
const exported = new Set(WebAssembly.Module.exports(new WebAssembly.Module(core)).map((e) => e.name));
const used = [...new Set([...glue.matchAll(/\bz\[`([^`]+)`\]/g)].map((x) => x[1]))];
if (!used.some((n) => n.startsWith('vpod:sandbox/executor@'))) fail('found no executor export in the glue');
const missing = used.filter((n) => !exported.has(n));
if (missing.length) fail(`vpod.core.wasm lacks what the glue calls: ${missing.join(', ')}`);
console.log(JSON.stringify({ interface: m.engineInterface, core: Object.fromEntries(names.map((n) => [n, `dist/component/${n}`])) }));
JS
)"
ENGINE_INTERFACE="$(node -p 'JSON.parse(process.argv[1]).interface' "$ENGINE")"
echo "== js-vpod: aot engine, interface $ENGINE_INTERFACE"

BUILD="$WORK/js-vpod-build"
rm -rf "$BUILD"
mkdir -p "$BUILD/node_modules/@capsule-run"
cp -R "$NPM" "$BUILD/node_modules/@capsule-run/vpod"
cp "$HERE/src/vpod.mjs" "$HERE/src/snapshots.json" "$BUILD/"
node -e '
const [out, engine, vpod, pkg, tier] = process.argv.slice(1);
const { interface: iface, core } = JSON.parse(engine);
const json = { vpod, package: pkg, tier, interface: iface, glue: "dist/component/vpod.js", core };
require("fs").writeFileSync(out, JSON.stringify(json, null, 2) + "\n");
' "$BUILD/engine.json" "$ENGINE" "$VERSION" "$PKG_VERSION" "$TIER"
(cd "$BUILD" && node "$ESBUILD/bin/esbuild" vpod.mjs --bundle --format=esm --platform=browser --conditions=browser \
  --target=es2024 --charset=utf8 --log-level=warning --outfile="$DEST/bin/vpod.mjs")
node --check "$DEST/bin/vpod.mjs"
chmod 644 "$DEST/bin/vpod.mjs"
find "$DEST/dist" -type f -exec chmod 644 {} +

GPL="$WORK/js-vpod-gpl"
GPL_NAME="$(node -p 'require(process.argv[1]).name' "$HERE/gpl-source.json")"
homescoop_fetch "$GPL_SRC_URL" "$GPL_SRC_SHA" "$WORK/$GPL_NAME.tar"
rm -rf "$GPL"
mkdir -p "$GPL/licences"
tar -xf "$WORK/$GPL_NAME.tar" -C "$GPL"
(cd "$GPL/$GPL_NAME" && shasum -a 256 -c SHA256SUMS >/dev/null) || { echo "js-vpod: $GPL_NAME.tar fails its own SHA256SUMS" >&2; exit 1; }
node - "$HERE/gpl-source.json" "$GPL/$GPL_NAME" <<'JS'
const { readFileSync } = require('node:fs');
const { createHash } = require('node:crypto');
const [lock, dir] = process.argv.slice(2);
for (const f of JSON.parse(readFileSync(lock, 'utf8')).files) {
  const got = createHash('sha256').update(readFileSync(`${dir}/${f.path}`)).digest('hex');
  if (got !== f.sha256) { console.error(`js-vpod: the source bundle's ${f.path} is ${got}, gpl-source.json pins ${f.sha256}`); process.exit(1); }
}
JS
xz -dc "$GPL/$GPL_NAME/distfiles/linux-6.18.tar.xz" | tar -xf - -C "$GPL/licences" linux-6.18/COPYING linux-6.18/LICENSES/preferred/GPL-2.0 linux-6.18/LICENSES/exceptions/Linux-syscall-note
tar -xjf "$GPL/$GPL_NAME/distfiles/busybox-1.37.0.tar.bz2" -C "$GPL/licences" busybox-1.37.0/LICENSE
tar -xzf "$GPL/$GPL_NAME/distfiles/apk-tools-v3.0.1.tar.gz" -C "$GPL/licences" apk-tools-v3.0.1/LICENSE
GPL_URL="$GPL_SRC_URL"

homescoop_stage_license "$UPSTREAM/LICENSE"
homescoop_notices_begin "@ai-ecoverse/js-vpod bundles @capsule-run/vpod $VERSION (Apache-2.0, LICENSE) with the code below."
cat >>"$HOMESCOOP_NOTICES" <<EOF

vpod's engine, dist/component/vpod.core.wasm, is upstream's ahead-of-time
build: upstream ran its guest snapshot alpine-3.23.0-256mb (sha256
$(node -p 'require(process.argv[1]).snapshot.sha256' "$HERE/gpl-source.json"))
through a trace and machine-translated the guest code that ran, RISC-V
machine code, into WebAssembly that is compiled into vpod.core.wasm. So
vpod.core.wasm contains code machine-translated from the guest software
listed under "Guest code in the engine" below: the Linux kernel, BusyBox,
apk-tools, musl, Python, uv, OpenSSL, zlib, bzip2, jq, Oniguruma and
libgcc, as Alpine Linux 3.23 builds them for riscv64.

The corresponding source of the GPL-2.0 components (linux-lts 6.18.0-r3,
busybox 1.37.0-r29, apk-tools 3.0.1-r1: the upstream source and Alpine's
build recipe and patches for each) is
$GPL_URL
(sha256 $GPL_SRC_SHA), made by packages/js-vpod/gpl-source.sh in
https://github.com/ai-ecoverse/homescoop.
EOF
eval "$(bash "$ROOT/scripts/install-rust.sh" "$RUST" "$WORK/rust-$RUST")"
export CARGO_HOME="$WORK/js-vpod-cargo"
homescoop_notice_rust "$UPSTREAM" wasm32-wasip2 "$ENGINE_RUST" --root wasi-component
homescoop_notice "@bytecodealliance/preview2-shim $SHIM_VERSION (Apache-2.0 WITH LLVM-exception), bundled in @capsule-run/vpod's dist" "$SHIM/LICENSE" -
homescoop_notice "@bytecodealliance/jco $JCO_VERSION (Apache-2.0 WITH LLVM-exception), whose runtime is in the generated glue dist/component/vpod.js" "$JCO/LICENSE" -
printf '\n# Guest code in the engine\n\nvpod.core.wasm contains code machine-translated from these programs and libraries of the snapshot alpine-3.23.0-256mb (Alpine Linux 3.23, riscv64).\n' >>"$HOMESCOOP_NOTICES"
homescoop_notice "Linux 6.18 (Alpine linux-lts 6.18.0-r3, the kernel and its modules; GPL-2.0-only)" \
  "$GPL/licences/linux-6.18/COPYING" - \
  "$GPL/licences/linux-6.18/LICENSES/preferred/GPL-2.0" - \
  "$GPL/licences/linux-6.18/LICENSES/exceptions/Linux-syscall-note" -
homescoop_notice "BusyBox 1.37.0 (Alpine busybox 1.37.0-r29; GPL-2.0-only)" "$GPL/licences/busybox-1.37.0/LICENSE" -
homescoop_notice "apk-tools 3.0.1 (Alpine apk-tools and libapk 3.0.1-r1; GPL-2.0-only)" "$GPL/licences/apk-tools-v3.0.1/LICENSE" -
homescoop_notice "musl 1.2.5 (Alpine musl 1.2.5-r21; MIT)" \
  https://raw.githubusercontent.com/kraj/musl/v1.2.5/COPYRIGHT f9bc4423732350eb0b3f7ed7e91d530298476f8fec0c6c427a1c04ade22655af
homescoop_notice "Python 3.12.16 (Alpine python3 3.12.16-r0; PSF-2.0)" \
  https://raw.githubusercontent.com/python/cpython/v3.12.16/LICENSE 3b2f81fe21d181c499c59a256c8e1968455d6689d269aa85373bfb6af41da3bf
homescoop_notice "uv 0.10.2 (Alpine uv 0.10.2-r0; Apache-2.0 OR MIT)" \
  https://raw.githubusercontent.com/astral-sh/uv/0.10.2/LICENSE-MIT 860e3d7a86b84e6a7012c7a635fc64df475cebc6cce34dfeb73a5982ec58176c \
  https://raw.githubusercontent.com/astral-sh/uv/0.10.2/LICENSE-APACHE c71d239df91726fc519c6eb72d318ec65820627232b2f796219e87dcf35d0ab4
printf '\nuv links the Rust crates that its Cargo.lock at 0.10.2 names, https://github.com/astral-sh/uv/blob/0.10.2/Cargo.lock; each crate'"'"'s licence and source are on crates.io.\n' >>"$HOMESCOOP_NOTICES"
homescoop_notice "OpenSSL 3.5.4 (Alpine libcrypto3 and libssl3 3.5.4-r0; Apache-2.0)" \
  https://raw.githubusercontent.com/openssl/openssl/openssl-3.5.4/LICENSE.txt 7d5450cb2d142651b8afa315b5f238efc805dad827d91ba367d8516bc9d49e7a
homescoop_notice "zlib 1.3.1 (Alpine zlib 1.3.1-r2; Zlib)" \
  https://raw.githubusercontent.com/madler/zlib/v1.3.1/LICENSE 845efc77857d485d91fb3e0b884aaa929368c717ae8186b66fe1ed2495753243
homescoop_notice "bzip2 1.0.8 (Alpine libbz2 1.0.8-r6; bzip2-1.0.6)" \
  "https://sourceware.org/git/?p=bzip2.git;a=blob_plain;f=LICENSE;hb=bzip2-1.0.8" c6dbbf828498be844a89eaa3b84adbab3199e342eb5cb2ed2f0d4ba7ec0f38a3
homescoop_notice "jq 1.8.2 (Alpine jq 1.8.2-r0, which the trace installed; MIT)" \
  https://raw.githubusercontent.com/jqlang/jq/jq-1.8.2/COPYING ad2b4a266b2268939c1446979759706077421cf906a203aa188c6f396e8cfd74
homescoop_notice "Oniguruma 6.9.10 (Alpine oniguruma 6.9.10-r0, which the trace installed with jq; BSD-2-Clause)" \
  https://raw.githubusercontent.com/kkos/oniguruma/v6.9.10/COPYING 70ba5469ea0bab6e18a32d7009068f996503168d27be57747e08da34337ff26f
homescoop_notice "libgcc 15.2.0 (Alpine gcc 15.2.0-r2's libgcc_s.so.1; GPL-3.0-or-later WITH GCC-exception-3.1)" \
  https://raw.githubusercontent.com/gcc-mirror/gcc/releases/gcc-15.2.0/COPYING3 8ceb4b9ee5adedde47b31e975c1d90c73ad27b6b165a1dcd80c7c545eb65b903 \
  https://raw.githubusercontent.com/gcc-mirror/gcc/releases/gcc-15.2.0/COPYING.RUNTIME 9d6b43ce4d8de0c878bf16b54d8e7a10d9bd42b75178153e3af6a815bdc90f74
homescoop_assert_no_package_links "$DEST"
echo "== js-vpod $PKG_VERSION: bin/vpod.mjs $(wc -c <"$DEST/bin/vpod.mjs" | tr -d ' ') bytes, $TIER engine"
