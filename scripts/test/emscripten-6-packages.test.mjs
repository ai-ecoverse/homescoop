import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { toolchainInputs } from '../list-touched-packages.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EM6_SHIMS = 'shims/slicc/em6/**';
const STACK_FIRST = 'scripts/stack-first.mjs';
const NOT_BEFORE_ITS_NEXT_RELEASE = { jq: [EM6_SHIMS, STACK_FIRST], gawk: [EM6_SHIMS] };

const buildOf = (name) => join(root, 'packages', name, 'build.sh');
const moved = readdirSync(join(root, 'packages'))
  .filter((name) => existsSync(buildOf(name)))
  .map((name) => ({ name, build: readFileSync(buildOf(name), 'utf8') }))
  .filter(({ build }) => build.includes('scripts/emscripten-6-env.sh'));

test('coreutils, gawk and jq are built with the emscripten 6 tree', () => {
  const names = moved.map(({ name }) => name);
  for (const name of ['coreutils', 'gawk', 'jq']) assert.ok(names.includes(name), `${name}/build.sh does not source scripts/emscripten-6-env.sh`);
});

for (const { name, build } of moved) {
  const later = NOT_BEFORE_ITS_NEXT_RELEASE[name] ?? [];

  test(`${name} sets the tree up before it compiles, and checks the linked wasm`, () => {
    const env = build.indexOf(`source "$ROOT/scripts/emscripten-6-env.sh" ${name} "$WORK/${name}-em"`);
    assert.ok(env > 0, `${name}/build.sh does not source scripts/emscripten-6-env.sh for ${name}`);
    for (const step of ['source "$ROOT/scripts/build-gnu-cli.sh"', 'homescoop_slicc_archive ', 'emconfigure ./configure']) {
      const at = build.indexOf(step);
      assert.ok(at < 0 || at > env, `${name}/build.sh runs ${step} before it sources scripts/emscripten-6-env.sh`);
    }
    if (!later.includes(STACK_FIRST)) assert.match(build, /\bstack-first\b/, `${name}/build.sh does not run stack-first`);
  });

  test(`${name} rebuilds when the tree, a patch to it, a shim or a check changes`, () => {
    assert.ok(toolchainInputs(name).includes('scripts/emscripten-6-env.sh'));
    const r = spawnSync(process.execPath, [join(root, 'scripts/read-recipe.mjs'), name, '--json'], { cwd: root, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const checks = ['musl-qsort', 'stack-first'].filter((check) => build.includes(check)).map((check) => `scripts/${check}.mjs`);
    const want = ['packages/wasm-emscripten/patches/**', 'packages/wasm-emscripten/package-patches/0014-libfs-symloop.patch', 'scripts/emscripten-6-patches/**', EM6_SHIMS, ...checks].filter((input) => !later.includes(input));
    const { inputs } = JSON.parse(r.stdout);
    assert.deepEqual(want.filter((input) => !inputs.includes(input)), []);
  });
}
