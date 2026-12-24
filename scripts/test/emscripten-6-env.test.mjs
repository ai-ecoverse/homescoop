import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SYMLOOP = 'packages/wasm-emscripten/package-patches/0014-libfs-symloop.patch';
const patches = readdirSync(join(root, 'scripts/emscripten-6-patches')).map((f) => `scripts/emscripten-6-patches/${f}`);
const TOOLS = ['emcc', 'em++', 'emar', 'emconfigure', 'emmake', 'emcmake'];

function before(patch) {
  const lines = [];
  for (const l of readFileSync(join(root, patch), 'utf8').split('\n').slice(2)) {
    const hunk = /^@@ -(\d+),/.exec(l);
    if (hunk) while (lines.length < Number(hunk[1]) - 1) lines.push(`filler ${lines.length + 1}`);
    else if (/^[ -]/.test(l)) lines.push(l.slice(1));
  }
  return `${lines.join('\n')}\n`;
}

function withRepo(fn, { version = '6.0.9-git', edit = () => {}, tree = '' } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'emscripten-6-env-')));
  try {
    for (const f of ['scripts/emscripten-6-env.sh', SYMLOOP, ...patches]) {
      mkdirSync(dirname(join(dir, f)), { recursive: true });
      copyFileSync(join(root, f), join(dir, f));
    }
    const em = join(dir, 'em/emscripten');
    for (const f of [SYMLOOP, ...patches]) {
      const file = join(em, /^--- a\/(.+)$/m.exec(readFileSync(join(dir, f), 'utf8'))[1]);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, before(f));
    }
    for (const t of TOOLS) {
      writeFileSync(join(em, t), `#!/bin/sh\necho ${version}\n`);
      chmodSync(join(em, t), 0o755);
    }
    mkdirSync(join(dir, 'em/llvm'));
    writeFileSync(join(dir, 'em/llvm/clang'), '#!/bin/sh\necho clang version 24\n');
    chmodSync(join(dir, 'em/llvm/clang'), 0o755);
    writeFileSync(join(dir, 'scripts/emscripten-tree.sh'), tree || `printf 'export EMSCRIPTEN_TREE=%q\\nexport EMSCRIPTEN_TREE_CONFIG=%q\\nexport EMSDK_RELEASE_LLVM=%q\\n' "$1/emscripten" "$1/config.py" "$1/llvm"\n`);
    edit(em, dir);
    const run = (args = ['jq', join(dir, 'em')]) => spawnSync('bash', ['-c', 'set -euo pipefail; EM_CACHE=/old; script="$1"; shift; source "$script" "$@"; printf "%s\\n" "emcc=$(command -v emcc)" "config=$EM_CONFIG" "cache=${EM_CACHE-unset}" "exported=$(env | grep -E "^(HOMESCOOP_EMSCRIPTEN_6|ac_cv_host)=" | sort | xargs)" built', 'build.sh', join(dir, 'scripts/emscripten-6-env.sh'), ...args], { encoding: 'utf8' });
    fn({ dir, em, run });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('sourcing it patches the tree and puts its tools first', () => {
  withRepo(({ dir, em, run }) => {
    const r = run();
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^jq-toolchain: PASS emscripten 6\.0\.9-git on clang version 24$/m);
    assert.deepEqual(r.stdout.trim().split('\n').slice(1), [`emcc=${em}/emcc`, `config=${dir}/em/config.py`, 'cache=unset', 'exported=HOMESCOOP_EMSCRIPTEN_6=1 ac_cv_host=wasm32-unknown-emscripten', 'built']);
    assert.match(readFileSync(join(em, 'src/lib/libfs.js'), 'utf8'), /nlinks <= \{\{\{ cDefs\.SYMLOOP_MAX \}\}\}/);
    assert.match(readFileSync(join(em, 'tools/link.py'), 'utf8'), /^ {2}if 'GLOBAL_BASE' not in user_settings and not settings\.USE_ASAN:$/m);
  });
});

test('the build stops when the tree cannot be made, has another version, or does not take a patch', () => {
  withRepo(({ run }) => {
    const r = run();
    assert.notEqual(r.status, 0);
    assert.doesNotMatch(r.stdout, /built|PASS/);
  }, { tree: 'echo "no network" >&2; exit 1\n' });
  withRepo(({ run }) => {
    const r = run();
    assert.equal(r.status, 1);
    assert.match(r.stderr, /^jq-toolchain: FAIL emcc -dumpversion is 4\.0\.23-git, not 6\.0\.9$/m);
    assert.doesNotMatch(r.stdout, /built/);
  }, { version: '4.0.23-git' });
  for (const f of [SYMLOOP, ...patches]) {
    withRepo(({ run }) => {
      const r = run();
      assert.equal(r.status, 1, f);
      assert.ok(r.stderr.includes(`jq-toolchain: FAIL ${basename(f)} does not apply`), r.stderr);
      assert.doesNotMatch(r.stdout, /built/);
    }, { edit: (em, dir) => writeFileSync(join(em, /^--- a\/(.+)$/m.exec(readFileSync(join(dir, f), 'utf8'))[1]), 'something else\n') });
  }
  withRepo(({ run }) => {
    const r = run();
    assert.equal(r.status, 1);
    assert.match(r.stderr, /^jq-toolchain: FAIL emar is .*, not .*\/em\/emscripten\/emar$/m);
  }, { edit: (em) => rmSync(join(em, 'emar')) });
  withRepo(({ run }) => {
    const r = run();
    assert.equal(r.status, 1);
    assert.match(r.stderr, /^jq-toolchain: FAIL patch leftovers in /m);
  }, { edit: (em) => writeFileSync(join(em, 'src/old.rej'), '') });
});

test('it must be sourced, with a package and a directory', () => {
  withRepo(({ dir, run }) => {
    for (const args of [[], ['jq'], ['jq', ''], ['', 'x'], ['jq', 'x', 'y']]) assert.equal(run(args).status, 2, args.join());
    const r = spawnSync('bash', [join(dir, 'scripts/emscripten-6-env.sh'), 'jq', join(dir, 'em')], { encoding: 'utf8' });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /^usage: source scripts\/emscripten-6-env\.sh <package> <tree dir>/);
  });
});
