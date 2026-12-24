import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { NUMPY, TZDATA, inPythonRange, pinErrors, pythonSeries, rangeAllowed, seriesRange, tzdataSeries } from '../check-exact-pins.mjs';
import { diffPackageJson } from '../diff-published.mjs';
import { satisfies } from '../cert-kernel-floor.mjs';

const SERIES = pythonSeries('2.5.4-1');
const PATCH_LINE = '>=2.5.4-1 <2.5.5';
const contourpy = (spec, field = 'dependencies') => ({ name: '@ai-ecoverse/py-contourpy', version: '1.4.0-15', [field]: { [NUMPY]: spec } });
const lines = SERIES.split(' || ');

test("numpy's series is pythonSeries of its floor: every later 2.5.x, and no 2.6", () => {
  assert.equal(lines[0], PATCH_LINE);
  assert.equal(lines[1], '>=2.5.5-1 <2.5.6');
  assert.equal(lines.at(-1), '>=2.5.29-1 <2.5.30');
  assert.equal(lines.length, 26);
  assert.equal(seriesRange(SERIES).floor, '2.5.4-1');
  for (const v of ['2.5.4-1', '2.5.4-7', '2.5.5-1', '2.5.5-3', '2.5.12-1', '2.5.29-2']) {
    assert.equal(satisfies(v, SERIES), true, v);
    assert.equal(inPythonRange(v, SERIES), true, v);
  }
  for (const v of ['2.3.2-12', '2.5.3-1', '2.5.4-0', '2.5.30-1', '2.6.0-1', '3.0.0-1']) {
    assert.equal(satisfies(v, SERIES), false, v);
    assert.equal(inPythonRange(v, SERIES), false, v);
  }
  for (const r of [PATCH_LINE, '^2.5.4-1', '>=2.5.4-1 <2.6.0']) {
    assert.equal(satisfies('2.5.4-7', r), true, r);
    assert.equal(satisfies('2.5.5-1', r), false, r);
  }
});

test("rangeAllowed: the numpy series only for py-numpy, only in a py-* package's dependencies", () => {
  const py = contourpy(SERIES);
  assert.equal(rangeAllowed(py, 'dependencies', NUMPY, SERIES), true);
  assert.equal(rangeAllowed(py, 'dependencies', NUMPY, PATCH_LINE), true);
  assert.equal(rangeAllowed(py, 'peerDependencies', NUMPY, SERIES), false);
  assert.equal(rangeAllowed(py, 'optionalDependencies', NUMPY, SERIES), false);
  for (const dep of ['@ai-ecoverse/py-scipy', '@ai-ecoverse/numpy', TZDATA]) assert.equal(rangeAllowed(py, 'dependencies', dep, SERIES), false, dep);
  assert.equal(rangeAllowed(py, 'dependencies', NUMPY, tzdataSeries('2026.6.0-1')), false);
  for (const name of ['@ai-ecoverse/wasm-emscripten', '@ai-ecoverse/aws-cli', '@ai-ecoverse/wasix-python']) assert.equal(rangeAllowed({ name }, 'dependencies', NUMPY, SERIES), false, name);
});

test('pinErrors, diff-published and the CLI accept the series and refuse every other form', () => {
  const before = { ...contourpy(PATCH_LINE), version: '1.4.0-14' };
  assert.deepEqual(pinErrors(contourpy(SERIES)), []);
  assert.deepEqual(diffPackageJson(before, contourpy(SERIES)).errors, []);
  const work = mkdtempSync(join(tmpdir(), 'numpy-series-'));
  try {
    const cli = (spec) => {
      const file = join(work, 'package.json');
      writeFileSync(file, JSON.stringify(contourpy(spec)));
      return spawnSync(process.execPath, [fileURLToPath(new URL('../check-exact-pins.mjs', import.meta.url)), '--file', file], { encoding: 'utf8' });
    };
    const ok = cli(SERIES);
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /check-exact-pins: PASS 1 package\.json/);
    for (const spec of [
      '*',
      'latest',
      '^2.5.4-1',
      '>=2.5.4-1 <2.6.0',
      lines.slice(0, 2).join(' || '),
      lines.slice(0, -1).join(' || '),
      lines.filter((_, i) => i !== 3).join(' || '),
      [...lines, '>=2.6.0-1 <2.6.1'].join(' || '),
      `${PATCH_LINE} || *`,
    ]) {
      assert.equal(pinErrors(contourpy(spec)).length, 1, spec);
      assert.equal(diffPackageJson(before, contourpy(spec)).errors.length, 1, spec);
      const r = cli(spec);
      assert.equal(r.status, 1, spec);
      assert.match(r.stderr, /is not an exact version/, spec);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

const root = fileURLToPath(new URL('../../', import.meta.url));
const manifest = (name) => JSON.parse(readFileSync(join(root, 'packages', name, 'package', 'package.json'), 'utf8'));

function leftOut(manifests, version) {
  return manifests
    .filter((m) => m.dependencies?.[NUMPY] && !satisfies(version, m.dependencies[NUMPY]))
    .map((m) => `${m.name.split('/')[1]} takes py-numpy ${m.dependencies[NUMPY]}, which leaves out this checkout's ${version}`);
}

test("every package takes this checkout's py-numpy, so no install gets two", () => {
  const { version } = manifest('py-numpy');
  const users = readdirSync(join(root, 'packages')).filter((n) => existsSync(join(root, 'packages', n, 'package', 'package.json'))).map(manifest).filter((m) => m.dependencies?.[NUMPY]);
  for (const name of ['py-contourpy', 'py-matplotlib', 'py-pandas', 'py-scipy']) assert.ok(users.some((m) => m.name === `@ai-ecoverse/${name}`), name);
  assert.deepEqual(leftOut(users, version), []);
  assert.deepEqual(leftOut([contourpy(PATCH_LINE)], '2.5.5-1'), [`py-contourpy takes py-numpy ${PATCH_LINE}, which leaves out this checkout's 2.5.5-1`]);
  assert.deepEqual(leftOut([contourpy(SERIES)], '2.5.5-1'), []);
});
