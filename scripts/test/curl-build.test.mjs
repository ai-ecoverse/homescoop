import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { recipeVersions, reportsVersions } from '../../packages/curl/cert/lib/version.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const dir = join(root, 'packages/curl');
const recipe = readFileSync(join(dir, 'recipe.yaml'), 'utf8');
const build = readFileSync(join(dir, 'build.sh'), 'utf8');
const pkg = JSON.parse(readFileSync(join(dir, 'package/package.json'), 'utf8'));
const says = ({ curl, mbedtls, zlib }, more = '') => `curl ${curl} (Emscripten) libcurl/${curl} mbedTLS/${mbedtls} zlib/${zlib}${more}\nRelease-Date: 2026-12-09\n`;

test('curl and Mbed TLS are both compiled and linked with the emscripten tree (homescoop#1887)', () => {
  assert.match(build, /eval "\$\(bash "\$ROOT\/scripts\/emscripten-tree\.sh" "\$WORK\/curl-em"\)"/, 'curl/build.sh does not build with scripts/emscripten-tree.sh');
  assert.match(build, /export EM_CONFIG="\$EMSCRIPTEN_TREE_CONFIG"/);
  assert.match(build, /curl-toolchain: PASS/);
  const path = build.search(/export PATH="\$EMSCRIPTEN_TREE:\$PATH"/);
  assert.ok(path > 0, 'curl/build.sh does not put the emscripten tree first on PATH');
  for (const use of [/emcmake cmake -S "\$MBED_SRC"/, /emcc -O2 -c/, /homescoop_slicc_archive /, /homescoop_em_cli_ldflags\)/, /emcmake cmake -S "\$CURL_SRC"/]) {
    assert.ok(build.search(use) > path, `curl/build.sh uses ${use} before it switches to the emscripten tree`);
  }
});

test('curl links musl\'s passwd functions from the tree, not slicc_pwd.c, which defines them again', () => {
  assert.match(build, /emar d "\$SLICC_A" slicc_pwd\.o/);
  assert.doesNotMatch(build, /homescoop_slicc_link_archive|homescoop_slicc_wrap_pwd/);
});

test('curl rebuilds when the emscripten tree or its patches change (homescoop#1887)', async () => {
  const { toolchainInputs } = await import('../list-touched-packages.mjs');
  assert.ok(toolchainInputs('curl').includes('scripts/emscripten-tree.sh'), toolchainInputs('curl').join(' '));
  const r = spawnSync(process.execPath, [join(root, 'scripts/read-recipe.mjs'), 'curl', '--json'], { cwd: root, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const inputs = JSON.parse(r.stdout).inputs || [];
  for (const want of ['packages/wasm-emscripten/patches/**', 'packages/wasm-emscripten/package-patches/0014-libfs-symloop.patch']) {
    assert.ok(inputs.includes(want), inputs.join(' '));
  }
});

test("Renovate follows curl's Mbed TLS on the 3.6 LTS line only (homescoop#2788)", () => {
  const m = /^ {2}mbedtls:\n {4}# renovate: datasource=github-releases depName=Mbed-TLS\/mbedtls extractVersion=(\S+)\n {4}version: "([^"]+)"$/m.exec(recipe);
  assert.ok(m, 'recipe.yaml has no # renovate: line right above sources.mbedtls.version');
  const re = new RegExp(m[1]);
  const tags = ['mbedtls-4.4.0', 'mbedtls-4.3.0', 'mbedtls-3.7.0', 'mbedtls-3.6.10', 'mbedtls-3.6.8', 'v3.6.3.1', 'mbedtls-3.60.1', 'mbedtls-2.28.10'];
  assert.deepEqual(tags.map((t) => re.exec(t)?.groups.version).filter(Boolean), ['3.6.10', '3.6.8']);
  assert.equal(re.exec(`mbedtls-${m[2]}`)?.groups.version, m[2], 'the pinned version is on the line Renovate follows');
});

test('the versions of curl, Mbed TLS and zlib are written in recipe.yaml only', () => {
  const v = recipeVersions();
  assert.equal(v.curl, pkg.homescoop.upstream);
  const cert = readdirSync(join(dir, 'cert'), { recursive: true }).filter((f) => f.endsWith('.mjs')).map((f) => join('cert', f));
  assert.ok(cert.length > 10, cert.join(' '));
  const notes = recipe.slice(recipe.indexOf('  notes: |'));
  const texts = { 'recipe.yaml notes': notes, 'build.sh': build };
  for (const f of cert) texts[f] = readFileSync(join(dir, f), 'utf8');
  for (const [where, text] of Object.entries(texts)) {
    for (const [what, version] of Object.entries(v)) {
      assert.ok(!text.includes(version) && !text.includes(version.replaceAll('.', '\\.')), `${where} names ${what} ${version}`);
    }
  }
});

test("curl --version with recipe.yaml's versions passes, and so does a later release", () => {
  reportsVersions(assert, says(recipeVersions()));
  const next = recipeVersions(recipe.replace(/^version: ".*"$/m, 'version: "8.25.0"').replace(/^( {4}version: ")3\.6\.\d+"$/m, '$13.6.9"'));
  assert.deepEqual([next.curl, next.mbedtls], ['8.25.0', '3.6.9']);
  reportsVersions(assert, says(next), next);
});

test('zlib 1.4 is wasm-zlib 1.4.0-N: a two-part zlib version matches its padded npm version', () => {
  const next = recipeVersions(recipe.replace(/wasm-zlib@[\d.]+-\d+/, 'wasm-zlib@1.4.0-1'));
  assert.equal(next.zlib, '1.4.0');
  reportsVersions(assert, says({ ...next, zlib: '1.4' }), next);
  assert.throws(() => reportsVersions(assert, says({ ...next, zlib: '1.3' }), next), /zlib 1\.4\.0/);
});

test('NEGATIVE: the published 8.22.0-10, an older Mbed TLS and an extra library fail the version row', () => {
  const v = recipeVersions();
  assert.throws(() => reportsVersions(assert, says({ curl: '8.22.0', mbedtls: '3.6.5', zlib: '1.3.1' })), /curl --version names recipe\.yaml's curl/);
  assert.throws(() => reportsVersions(assert, says({ ...v, mbedtls: '3.6.5' })), /names libcurl .* Mbed TLS/);
  assert.throws(() => reportsVersions(assert, says(v, ' nghttp2/1.68.0')), /and no other library/);
});

test('NEGATIVE: a recipe that names no version fails', () => {
  assert.throws(() => recipeVersions(recipe.replace(/^version: ".*"$/m, 'version: "latest"')), /no X\.Y\.Z version for curl/);
  assert.throws(() => recipeVersions(recipe.replace('  mbedtls:', '  tls:')), /no X\.Y\.Z version for Mbed TLS/);
});
