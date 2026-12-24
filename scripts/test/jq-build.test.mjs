import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (f) => readFileSync(join(root, 'packages/jq', f), 'utf8');
const build = read('build.sh');

test('jq is compiled and linked with the emscripten 6 tree, and its qsort is checked', () => {
  const at = (re) => build.search(re);
  const env = at(/^source "\$ROOT\/scripts\/emscripten-6-env\.sh" jq "\$WORK\/jq-em"$/m);
  assert.ok(env > 0, 'jq/build.sh does not source scripts/emscripten-6-env.sh');
  for (const use of [/homescoop_slicc_archive /, /homescoop_em_cli_ldflags\)/, /emconfigure \.\/configure/, /emmake make/]) assert.ok(at(use) > env, `jq/build.sh uses ${use} before the emscripten 6 tree`);
  const check = at(/gate\.mjs" musl-qsort -- node "\$ROOT\/scripts\/musl-qsort\.mjs" "\$SRC\/jq\.wasm"/);
  assert.ok(check > at(/emmake make -j/), 'jq/build.sh does not check the linked jq.wasm with scripts/musl-qsort.mjs');
  assert.ok(check < at(/homescoop_stage_cli "\$SRC" jq/), 'the check comes before the package is staged');
});

test('jq rebuilds when the tree, a patch to it or the check changes', async () => {
  const { toolchainInputs } = await import('../list-touched-packages.mjs');
  const own = toolchainInputs('jq');
  for (const want of ['scripts/emscripten-6-env.sh', 'scripts/emscripten-tree.sh']) assert.ok(own.includes(want), own.join(' '));
  const r = spawnSync(process.execPath, [join(root, 'scripts/read-recipe.mjs'), 'jq', '--json'], { cwd: root, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).inputs, ['packages/wasm-emscripten/patches/**', 'packages/wasm-emscripten/package-patches/0014-libfs-symloop.patch', 'scripts/emscripten-6-patches/**', 'scripts/musl-qsort.mjs', 'scripts/stack-first.mjs', 'shims/slicc/em6/**']);
});

test('the nesting limit is the same in build.sh, the cert and the README, and the stack holds it', async () => {
  const { LEVELS } = await import('../../packages/jq/cert/deep.mjs');
  const levels = Number(/^LEVELS=(\d+)$/m.exec(build)[1]);
  assert.equal(levels, LEVELS);
  assert.match(build, /-DMAX_\$\{limit\}_DEPTH=\$LEVELS/);
  assert.match(build, /CPPFLAGS="\$DEPTH_LIMITS"/);
  assert.ok(read('package/README.md').includes(`JSON nested up to ${levels.toLocaleString('en-US')} levels (upstream: 10,000)`), 'README');
  const stack = Number(/-sSTACK_SIZE=(\d+)/.exec(build)[1]);
  const delpaths = 2857;
  assert.ok(stack >= 1.5 * levels * delpaths, `${stack} bytes of stack for ${levels} levels`);
});
