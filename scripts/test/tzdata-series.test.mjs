import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PYTHON, TZDATA, TZDATA_PER_YEAR, pinErrors, pythonSeries, rangeAllowed, tzdataRange, tzdataSeries } from '../check-exact-pins.mjs';
import { diffPackageJson } from '../diff-published.mjs';
import { satisfies } from '../cert-kernel-floor.mjs';

const SERIES = tzdataSeries('2026.6.0-1');
const PATCH_LINE = '>=2026.4.0-5 <2026.4.1';
const pandas = (spec, field = 'dependencies') => ({ name: '@ai-ecoverse/py-pandas', version: '3.0.6-7', [field]: { [TZDATA]: spec } });

test('tzdataSeries: the floor, the rest of its year and all of the next', () => {
  assert.equal(TZDATA_PER_YEAR, 15);
  const lines = SERIES.split(' || ');
  assert.equal(lines.length, 25);
  assert.equal(lines[0], '>=2026.6.0-1 <2026.6.1');
  assert.equal(lines[1], '>=2026.7.0-1 <2026.7.1');
  assert.equal(lines[9], '>=2026.15.0-1 <2026.15.1');
  assert.equal(lines[10], '>=2027.1.0-1 <2027.1.1');
  assert.equal(lines.at(-1), '>=2027.15.0-1 <2027.15.1');
  assert.equal(tzdataSeries('2026.4.0-5').split(' || ')[0], '>=2026.4.0-5 <2026.4.1');
  assert.equal(tzdataSeries('2026.15.0-1').split(' || ').length, 16);
  for (const bad of ['2026.6.0', '2026.6.1-1', '2026.0.0-1', '2026.6.0-0', '2026.16.0-1', '2026.06.0-1', '3.15.0-1', '>=2026.6.0-1', null]) {
    assert.equal(tzdataSeries(bad), null, String(bad));
  }
});

test('npm semver: the series takes every release through the next year, the patch line and wider ranges do not', () => {
  for (const v of ['2026.6.0-1', '2026.6.0-3', '2026.7.0-1', '2026.15.0-2', '2027.1.0-1', '2027.15.0-1']) assert.equal(satisfies(v, SERIES), true, v);
  for (const v of ['2026.4.0-5', '2026.5.0-1', '2026.6.0-0', '2026.16.0-1', '2028.1.0-1']) assert.equal(satisfies(v, SERIES), false, v);
  for (const r of [PATCH_LINE, '>=2026.4.0-5 <2027.0.0', '>=2026.4.0-5 <2027.0.0-0', '^2026.4.0-5']) {
    assert.equal(satisfies('2026.4.0-5', r), true, r);
    assert.equal(satisfies('2026.6.0-1', r), false, r);
  }
});

test('tzdataRange: only the canonical string', () => {
  const lines = SERIES.split(' || ');
  assert.deepEqual(tzdataRange(SERIES), { floor: '2026.6.0-1', last: '2027.15.0', lines });
  for (const bad of [
    lines[0],
    lines.slice(0, -1).join(' || '),
    [...lines, '>=2028.1.0-1 <2028.1.1'].join(' || '),
    lines.filter((_, i) => i !== 3).join(' || '),
    lines.join('||'),
    `${SERIES} `,
    `${lines[0]} || *`,
    pythonSeries('3.15.0-1'),
    '*',
    undefined,
  ]) assert.equal(tzdataRange(bad), null, String(bad).slice(0, 60));
});

test('rangeAllowed: the tzdata series only for py-tzdata, only in a py-* package\'s dependencies', () => {
  const py = pandas(SERIES);
  assert.equal(rangeAllowed(py, 'dependencies', TZDATA, SERIES), true);
  assert.equal(rangeAllowed(py, 'dependencies', TZDATA, PATCH_LINE), true);
  assert.equal(rangeAllowed(py, 'peerDependencies', TZDATA, SERIES), false);
  assert.equal(rangeAllowed(py, 'optionalDependencies', TZDATA, SERIES), false);
  assert.equal(rangeAllowed(py, 'dependencies', '@ai-ecoverse/py-pytz', SERIES), false);
  assert.equal(rangeAllowed(py, 'dependencies', '@ai-ecoverse/tzdata', SERIES), false);
  assert.equal(rangeAllowed(py, 'dependencies', PYTHON, SERIES), false);
  assert.equal(rangeAllowed(py, 'dependencies', TZDATA, pythonSeries('3.15.0-1')), false);
  assert.equal(rangeAllowed({ name: '@ai-ecoverse/wasm-emscripten' }, 'dependencies', TZDATA, SERIES), false);
  assert.equal(rangeAllowed({ name: '@ai-ecoverse/aws-cli' }, 'dependencies', TZDATA, SERIES), false);
});

test('pinErrors, diff-published and the CLI accept the series and still refuse *, latest and a wider range', () => {
  assert.deepEqual(pinErrors(pandas(SERIES)), []);
  assert.deepEqual(diffPackageJson({ ...pandas(PATCH_LINE), version: '3.0.6-6' }, pandas(SERIES)).errors, []);
  const work = mkdtempSync(join(tmpdir(), 'tzdata-series-'));
  try {
    const cli = (spec) => {
      const file = join(work, 'package.json');
      writeFileSync(file, JSON.stringify(pandas(spec)));
      return spawnSync(process.execPath, [fileURLToPath(new URL('../check-exact-pins.mjs', import.meta.url)), '--file', file], { encoding: 'utf8' });
    };
    const ok = cli(SERIES);
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /check-exact-pins: PASS 1 package\.json/);
    for (const spec of ['*', 'latest', '>=2026.6.0-1 <2028.0.0', '^2026.6.0-1']) {
      assert.equal(pinErrors(pandas(spec)).length, 1, spec);
      assert.equal(diffPackageJson({ ...pandas(PATCH_LINE), version: '3.0.6-6' }, pandas(spec)).errors.length, 1, spec);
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
    .filter((m) => m.dependencies?.[TZDATA] && !satisfies(version, m.dependencies[TZDATA]))
    .map((m) => `${m.name.split('/')[1]} takes py-tzdata ${m.dependencies[TZDATA]}, which leaves out this checkout's ${version}`);
}

test("every package takes this checkout's py-tzdata, so new time zones reach its users (#2848)", () => {
  const { version } = manifest('py-tzdata');
  const users = readdirSync(join(root, 'packages')).filter((n) => existsSync(join(root, 'packages', n, 'package', 'package.json'))).map(manifest).filter((m) => m.dependencies?.[TZDATA]);
  assert.ok(users.some((m) => m.name === '@ai-ecoverse/py-pandas'));
  assert.deepEqual(leftOut(users, version), []);
  assert.deepEqual(leftOut([pandas(PATCH_LINE)], '2026.6.0-1'), [`py-pandas takes py-tzdata ${PATCH_LINE}, which leaves out this checkout's 2026.6.0-1`]);
});
