import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { toolchainInputs } from '../list-touched-packages.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const build = readFileSync(join(root, 'packages/git/build.sh'), 'utf8');
const recipe = readFileSync(join(root, 'packages/git/recipe.yaml'), 'utf8');

test('git is compiled and linked with the emscripten tree wasm-curl is built on', () => {
  assert.match(build, /eval "\$\(bash "\$ROOT\/scripts\/emscripten-tree\.sh" "\$WORK\/git-em"\)"/);
  assert.match(build, /export EM_CONFIG="\$EMSCRIPTEN_TREE_CONFIG"/);
  const path = build.search(/export PATH="\$EMSCRIPTEN_TREE:\$PATH"/);
  assert.ok(path > 0, 'git/build.sh does not put the emscripten tree first on PATH');
  for (const use of [/homescoop_slicc_archive /, /homescoop_em_cli_ldflags\)/, /emmake make/]) {
    assert.ok(build.search(use) > path, `git/build.sh uses ${use} before it switches to the emscripten tree`);
  }
});

test("git links musl's passwd functions from the tree, not slicc_pwd.c, which defines them again", () => {
  assert.match(build, /emar d "\$SLICC_A" slicc_pwd\.o/);
  assert.doesNotMatch(build, /homescoop_slicc_link_archive|homescoop_slicc_wrap_pwd/);
});

test('git rebuilds when the emscripten tree or its patches change', () => {
  assert.ok(toolchainInputs('git').includes('scripts/emscripten-tree.sh'), toolchainInputs('git').join(' '));
  const r = spawnSync(process.execPath, [join(root, 'scripts/read-recipe.mjs'), 'git', '--json'], { cwd: root, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const inputs = JSON.parse(r.stdout).inputs || [];
  for (const want of ['packages/wasm-emscripten/patches/**', 'packages/wasm-emscripten/package-patches/0014-libfs-symloop.patch']) {
    assert.ok(inputs.includes(want), inputs.join(' '));
  }
});

test('the notices take the versions of curl, Mbed TLS and zlib from the pinned packages', () => {
  for (const [name, v] of [['curl \\/ libcurl', 'CURL_VER'], ['Mbed TLS', 'MBED_VER'], ['zlib', 'ZLIB_VER']]) {
    assert.match(build, new RegExp(`homescoop_notice "${name} \\$${v} `));
    assert.match(build, new RegExp(`^${v}="\\$\\(.*\\$PREFIX\\/`, 'm'));
  }
  const written = build.split('\n').filter((l) => /curl|mbed|zlib/i.test(l) && !/git-toolchain/.test(l)).flatMap((l) => l.match(/\b\d+[._]\d+[._]\d+\b/g) || []);
  assert.deepEqual(written, [], 'build.sh names a version of a linked library by hand');
  assert.match(recipe, /^ {4}- "@ai-ecoverse\/wasm-curl@\d+\.\d+\.\d+-\d+"$/m);
});
