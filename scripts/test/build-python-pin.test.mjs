import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pythonSeries } from '../check-exact-pins.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PY = '@ai-ecoverse/wasix-python';
const FLOOR = '3.15.0-8';

export function pinGuard(script) {
  const lines = script.split('\n');
  const start = lines.findIndex((l) => l.startsWith('PIN="$(node -p ') && l.includes(`dependencies['${PY}']`));
  if (start < 0) return null;
  const end = lines.findIndex((l, i) => i > start && l.startsWith('[[ "$PIN" == '));
  return end < 0 ? null : lines.slice(start, end + 1).join('\n');
}

function guarded(dir = root) {
  const out = new Map();
  for (const pkg of readdirSync(join(dir, 'packages')).sort()) {
    const file = join(dir, 'packages', pkg, 'build.sh');
    if (!existsSync(file)) continue;
    const guard = pinGuard(readFileSync(file, 'utf8'));
    if (guard) out.set(pkg, guard);
  }
  return out;
}

export function runGuard(guard, pin, pyver = FLOOR) {
  const dest = mkdtempSync(join(tmpdir(), 'homescoop-pin-guard-'));
  try {
    writeFileSync(join(dest, 'package.json'), JSON.stringify({ dependencies: { [PY]: pin } }));
    const r = spawnSync('bash', ['-euo', 'pipefail', '-c', guard], {
      env: { ...process.env, ROOT: root, DEST: dest, PYVER: pyver },
      encoding: 'utf8',
    });
    return { status: r.status, stderr: r.stderr };
  } finally {
    rmSync(dest, { recursive: true, force: true });
  }
}

test('py-scipy/build.sh checks its wasix-python pin with pythonSeries (homescoop#2536)', () => {
  assert.ok(guarded().has('py-scipy'), 'py-scipy: no pin guard found in build.sh');
});

test('pinGuard finds the wasix-python pin check in the py-* build.sh files that have one', () => {
  const found = [...guarded().keys()];
  for (const pkg of ['py-bcrypt', 'py-cryptography', 'py-pandas']) assert.ok(found.includes(pkg), `${pkg}: no pin guard found in build.sh`);
  assert.equal(pinGuard('PYVER=1\necho hi\n'), null);
  assert.equal(pinGuard(`PIN="$(node -p "require('x').dependencies['${PY}']")"\necho no guard\n`), null);
  assert.ok(found.includes('py-numpy'), 'py-numpy: no pin guard found in build.sh (homescoop#2556)');
});

test('py-contourpy/build.sh checks its wasix-python pin with pythonSeries (homescoop#2536)', () => {
  assert.ok(guarded().has('py-contourpy'), 'py-contourpy: no pin guard found in build.sh');
});

test('py-matplotlib/build.sh checks its wasix-python pin with pythonSeries (homescoop#2556)', () => {
  assert.ok(guarded().has('py-matplotlib'), 'py-matplotlib: no pin guard found in build.sh');
});

test('py-pynacl/build.sh checks its wasix-python pin with pythonSeries (homescoop#2536)', () => {
  assert.ok(guarded().has('py-pynacl'), 'py-pynacl: no pin guard found in build.sh');
});

test('py-pillow/build.sh checks its wasix-python pin with pythonSeries (homescoop#2536)', () => {
  assert.ok(guarded().has('py-pillow'), 'py-pillow: no pin guard found in build.sh');
});

test('py-kiwisolver/build.sh checks its wasix-python pin with pythonSeries (homescoop#2536)', () => {
  assert.ok(guarded().has('py-kiwisolver'), 'py-kiwisolver: no pin guard found in build.sh');
});

test('py-cffi/build.sh checks its wasix-python pin with pythonSeries (homescoop#2536)', () => {
  assert.ok(guarded().has('py-cffi'), 'py-cffi: no pin guard found in build.sh');
});

test('a build.sh pin guard takes the series range package.json declares (homescoop#1939), and nothing else', () => {
  const series = pythonSeries(FLOOR);
  for (const [pkg, guard] of guarded()) {
    const ok = runGuard(guard, series);
    assert.equal(ok.status, 0, `${pkg}/build.sh refuses pythonSeries('${FLOOR}'): ${ok.stderr}`);
    for (const [pin, pyver] of [
      [`>=${FLOOR} <3.15.1`, FLOOR],
      [pythonSeries('3.15.0-7'), FLOOR],
      [series, '3.15.0-9'],
    ]) {
      const bad = runGuard(guard, pin, pyver);
      assert.equal(bad.status, 1, `${pkg}/build.sh takes ${pin.slice(0, 40)}… against wasix-python ${pyver}`);
      assert.match(bad.stderr, new RegExp(`^homescoop ${pkg}: .*wasix-python ${pyver.replaceAll('.', '\\.')}`), pkg);
    }
  }
});
