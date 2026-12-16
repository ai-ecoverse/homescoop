import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PKG = join(ROOT, 'packages/wasix-python');
const PATCHES = join(PKG, 'patches');

function patchStep(sh) {
  const lines = sh.split('\n');
  const from = lines.indexOf('SRCDIR="$B/Python-$VER"');
  const to = lines.findIndex((l, i) => i > from && l.startsWith("grep -q -- '--initial-memory=41943040'"));
  assert.ok(from >= 0 && to > from, 'build.sh has the CPython source and patch step');
  return lines.slice(from, to).join('\n');
}

const STEP = patchStep(readFileSync(join(PKG, 'build.sh'), 'utf8'));
const NAMES = [...new Set(STEP.match(/\bcpython-[a-z0-9]+(?:-[a-z0-9]+)*\b/g))];

function gnuPatch() {
  for (const tool of ['patch', 'gpatch']) {
    const r = spawnSync(tool, ['--version'], { encoding: 'utf8' });
    if (r.status === 0 && /^GNU patch/.test(r.stdout)) {
      const w = spawnSync('bash', ['-c', `command -v ${tool}`], { encoding: 'utf8' });
      return w.stdout.trim();
    }
  }
  assert.fail('these tests need GNU patch as patch or gpatch');
}

const body = (name) => Array.from({ length: 20 }, (_, i) => `${name} ${i + 1}`);

function patchFor(name) {
  const b = body(name);
  const ctx = (from, to) => b.slice(from, to).map((l) => ` ${l}\n`).join('');
  return `--- a/${name}.txt\n+++ b/${name}.txt\n@@ -7,7 +7,7 @@\n${ctx(6, 9)}-${b[9]}\n+${name} changed\n${ctx(10, 13)}`;
}

function fixture(t, { moved = {}, broken = [] } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'homescoop-wasix-python-patches-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const src = join(root, 'src', 'Python-9.9.9');
  mkdirSync(src, { recursive: true });
  mkdirSync(join(root, 'pkg', 'patches'), { recursive: true });
  for (const name of NAMES) {
    const lines = [...Array.from({ length: moved[name] ?? 0 }, (_, i) => `moved ${i + 1}`), ...body(name)];
    if (broken.includes(name)) lines[8 + (moved[name] ?? 0)] = 'not the context';
    writeFileSync(join(src, `${name}.txt`), `${lines.join('\n')}\n`);
    writeFileSync(join(root, 'pkg', 'patches', `${name}.patch`), patchFor(name));
  }
  const tar = spawnSync('tar', ['-czf', join(root, 'python.tgz'), '-C', join(root, 'src'), 'Python-9.9.9'], { env: { ...process.env, COPYFILE_DISABLE: '1' }, encoding: 'utf8' });
  assert.equal(tar.status, 0, tar.stderr);
  return root;
}

function run(root, env = {}) {
  return spawnSync('bash', ['-c', `set -euo pipefail\n${STEP}\n`], {
    env: { ...process.env, B: join(root, 'work'), VER: '9.9.9', PY_TGZ: join(root, 'python.tgz'), PKG: join(root, 'pkg'), ...env },
    encoding: 'utf8',
  });
}

const patched = (root, name) => readFileSync(join(root, 'work', 'Python-9.9.9', `${name}.txt`), 'utf8');

function fakeTools(t, tools) {
  const dir = mkdtempSync(join(tmpdir(), 'homescoop-wasix-python-patch-bin-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [name, target] of Object.entries(tools)) {
    if (target.startsWith('/')) symlinkSync(target, join(dir, name));
    else {
      writeFileSync(join(dir, name), `#!/bin/sh\n${target}\n`);
      chmodSync(join(dir, name), 0o755);
    }
  }
  return `${dir}${delimiter}${process.env.PATH}`;
}

test('build.sh applies every patches/cpython-*.patch', () => {
  const files = readdirSync(PATCHES).filter((f) => /^cpython-.*\.patch$/.test(f)).map((f) => f.replace(/\.patch$/, ''));
  assert.deepEqual([...NAMES].sort(), files.sort());
});

test('patches whose hunks match at their own lines apply, in build.sh order', (t) => {
  gnuPatch();
  const root = fixture(t);
  const r = run(root);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(r.stdout.split('\n').filter((l) => l.startsWith('  applied ')), NAMES.map((n) => `  applied ${n}.patch`));
  for (const name of NAMES) assert.match(patched(root, name), new RegExp(`^${name} changed$`, 'm'));
});

test('a hunk that applies at an offset fails the build and names the patch (homescoop#2523)', (t) => {
  gnuPatch();
  for (const name of [NAMES[0], 'cpython-multiprocessing-wasix', NAMES.at(-1)]) {
    const root = fixture(t, { moved: { [name]: 2 } });
    const r = run(root);
    assert.notEqual(r.status, 0, `${name} at an offset: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /^Hunk #1 succeeded at 9 \(offset 2 lines\)\.$/m);
    assert.match(r.stderr, new RegExp(`homescoop wasix-python: ${name}\\.patch applies a hunk away from its own line; regenerate it against Python-9\\.9\\.9`));
    const i = NAMES.indexOf(name);
    assert.deepEqual(r.stdout.split('\n').filter((l) => l.startsWith('  applied ')), NAMES.slice(0, i).map((n) => `  applied ${n}.patch`));
  }
});

test('a hunk whose context does not match fails the build and names the patch', (t) => {
  gnuPatch();
  const root = fixture(t, { broken: ['cpython-subprocess-posix-spawn'] });
  const r = run(root);
  assert.notEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stderr, /homescoop wasix-python: cpython-subprocess-posix-spawn\.patch does not apply to Python-9\.9\.9/);
});

test('without GNU patch the build stops: BSD patch applies an offset without saying so', (t) => {
  const gnu = gnuPatch();
  const bsd = 'case "$1" in --version) echo "patch 2.0-12u11-Apple";; *) cat >/dev/null;; esac';
  let r = run(fixture(t, { moved: { [NAMES[0]]: 2 } }), { PATH: fakeTools(t, { patch: bsd, gpatch: bsd }) });
  assert.notEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stderr, /homescoop wasix-python: the CPython patches need GNU patch \(patch or gpatch\)/);
  const root = fixture(t, { moved: { [NAMES[0]]: 2 } });
  r = run(root, { PATH: fakeTools(t, { patch: bsd, gpatch: gnu }) });
  assert.notEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stderr, new RegExp(`${NAMES[0]}\\.patch applies a hunk away from its own line`));
});

function hunks(file) {
  const out = [];
  for (const l of readFileSync(join(PATCHES, file), 'utf8').split('\n')) {
    if (l.startsWith('@@')) out.push([]);
    else if (out.length) out.at(-1).push(l);
  }
  return out;
}

test("the configure hunks that drop py_cv_module_* lines start at configure's WASI) : line, so they match only the WASI case", () => {
  for (const file of ['cpython-configure-wasix.patch', 'cpython-multiprocessing-wasix.patch']) {
    const modules = hunks(file).filter((h) => h.some((l) => l.startsWith('-    py_cv_module_')));
    assert.ok(modules.length > 0, `${file} drops py_cv_module_* lines`);
    for (const h of modules) {
      assert.equal(h[0], '   WASI) :', `${file}: a module hunk starts at "  WASI) :", not at a line the Emscripten case shares: ${h.slice(0, 3).join(' | ')}`);
      assert.ok(!h.some((l) => /Emscripten\) :/.test(l)), `${file}: no Emscripten case in the hunk`);
    }
  }
});
