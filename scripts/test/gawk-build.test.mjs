import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const build = readFileSync(join(root, 'packages/gawk/build.sh'), 'utf8');

test('gawk is built with the emscripten 6 tree, and its linked wasm is checked', () => {
  const env = build.indexOf('source "$ROOT/scripts/emscripten-6-env.sh" gawk "$WORK/gawk-em"');
  const gnu = build.indexOf('source "$ROOT/scripts/build-gnu-cli.sh"');
  assert.ok(env > 0 && env < gnu, 'gawk/build.sh does not source scripts/emscripten-6-env.sh before build-gnu-cli.sh');
  assert.ok(build.indexOf('for check in musl-qsort stack-first; do') > gnu, 'gawk/build.sh does not check the linked wasm');
  assert.match(build, /gate\.mjs" "\$check" -- node "\$ROOT\/scripts\/\$check\.mjs" "\$HOMESCOOP_PKG\/package\/bin\/gawk\.wasm"/);
});

test('gawk rebuilds when the tree, a patch to it or a check changes', async () => {
  const { toolchainInputs } = await import('../list-touched-packages.mjs');
  assert.ok(toolchainInputs('gawk').includes('scripts/emscripten-6-env.sh'));
  const r = spawnSync(process.execPath, [join(root, 'scripts/read-recipe.mjs'), 'gawk', '--json'], { cwd: root, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).inputs, ['packages/wasm-emscripten/patches/**', 'packages/wasm-emscripten/package-patches/0014-libfs-symloop.patch', 'scripts/emscripten-6-patches/**', 'scripts/musl-qsort.mjs', 'scripts/stack-first.mjs']);
});

test("build-common.sh leaves slicc_pwd.c to the emscripten 6 tree's libc, and only there", () => {
  const dir = mkdtempSync(join(tmpdir(), 'gawk-build-'));
  try {
    for (const tool of ['emcc', 'emar']) {
      writeFileSync(join(dir, tool), `#!/usr/bin/env bash\nset -e\nout=\nif [[ $(basename "$0") == emar ]]; then out="$2"; printf '%s\\n' "\${@:3}" >"$out"; exit; fi\nwhile (($#)); do [[ "$1" != -o ]] || out="$2"; shift; done\n: >"$out"\n`);
      chmodSync(join(dir, tool), 0o755);
    }
    const run = (extra) => {
      const r = spawnSync('bash', ['-c', 'set -euo pipefail; source "$HOMESCOOP_ROOT/scripts/build-common.sh"; homescoop_slicc_archive "$WORK/a.a" clinet >&2; echo "members=$(xargs -n1 basename <"$WORK/a.a" | tr "\\n" " ")"; echo "wrap=$(homescoop_slicc_wrap_pwd)"; echo "flags=$(homescoop_em_cli_ldflags)"'], { encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, HOMESCOOP_ROOT: root, HOMESCOOP_WORK: dir, PREFIX: join(dir, 'prefix'), HOMESCOOP_EMSCRIPTEN_6: '', EM_CACHE: '', ...extra } });
      assert.equal(r.status, 0, r.stderr);
      return Object.fromEntries(r.stdout.trim().split('\n').map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
    };
    const old = run({});
    assert.match(old.members, /\bslicc_pwd\.o\b/);
    assert.match(old.wrap, /--wrap=getpwuid/);
    assert.doesNotMatch(old.flags, /-sEXECUTABLE/);
    const tree = run({ HOMESCOOP_EMSCRIPTEN_6: '1' });
    assert.equal(tree.members, old.members.replace('slicc_pwd.o ', ''));
    assert.equal(tree.wrap, '');
    assert.match(tree.flags, / -sEXECUTABLE=0$/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
