import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { PERL, PERL_CONSUMERS, PERL_LAST, PERL_MINORS, PYTHON, inPerlRange, perlRange, perlSeries, pinErrors, pythonSeries, rangeAllowed } from '../check-exact-pins.mjs';
import { diffPackageJson } from '../diff-published.mjs';
import { fakePython, lockErrors, lockFor, newestFrom } from '../browser-cert/python-range.mjs';
import { perlProbes, rangeProblem } from '../browser-cert/perl-range.mjs';
import { satisfies } from '../cert-kernel-floor.mjs';

const SERIES = perlSeries('5.42.3-1');
const AUTOCONF = '@ai-ecoverse/wasix-autoconf';
const autoconf = (spec, field = 'dependencies') => ({ name: AUTOCONF, version: '2.73.0-2', [field]: { [PERL]: spec } });

test('perlSeries: the floor, the rest of its minor through .9, and all of 5.44', () => {
  assert.deepEqual([PERL_MINORS, PERL_LAST], [[42, 44], 9]);
  const lines = SERIES.split(' || ');
  assert.equal(lines.length, 17);
  assert.deepEqual([lines[0], lines[1], lines[6], lines[7], lines.at(-1)], ['>=5.42.3-1 <5.42.4', '>=5.42.4-1 <5.42.5', '>=5.42.9-1 <5.42.10', '>=5.44.0-1 <5.44.1', '>=5.44.9-1 <5.44.10']);
  assert.equal(perlSeries('5.42.3-7').split(' || ')[0], '>=5.42.3-7 <5.42.4');
  assert.equal(perlSeries('5.44.1-1').split(' || ').length, 9);
  for (const bad of ['5.42.3', '5.42.3-0', '5.42.3-01', '5.42.9-1', '5.43.1-1', '5.46.0-1', '6.42.3-1', '>=5.42.3-1', null]) assert.equal(perlSeries(bad), null, String(bad));
});

test('inPerlRange agrees with npm semver, which a minor-wide range would not satisfy', () => {
  for (const y of [41, 42, 43, 44, 45, 46]) for (let z = 0; z <= PERL_LAST + 2; z++) for (const n of [0, 1, 2, 24]) assert.equal(inPerlRange(`5.${y}.${z}-${n}`, SERIES), satisfies(`5.${y}.${z}-${n}`, SERIES), `5.${y}.${z}-${n}`);
  for (const v of ['5.42.3-1', '5.42.3-12', '5.42.4-1', '5.42.9-3', '5.44.0-1', '5.44.9-1']) assert.equal(inPerlRange(v, SERIES), true, v);
  for (const v of ['5.42.0-24', '5.42.2-1', '5.42.10-1', '5.43.4-1', '5.45.1-1', '5.46.0-1', '6.0.0-1']) assert.equal(inPerlRange(v, SERIES), false, v);
  for (const r of ['>=5.42.3-1 <5.46.0', '>=5.42.3-1 <5.46.0-0', '^5.42.3-1']) assert.equal(satisfies('5.44.0-1', r), false, r);
  assert.equal(inPerlRange('5.42.0-24', '5.42.0-24'), true);
  assert.equal(inPerlRange('5.42.3-1', '5.42.0-24'), false);
});

test('perlRange: only the canonical string, and one that ends at an earlier minor stays valid when a minor is added', () => {
  const lines = SERIES.split(' || ');
  assert.deepEqual(perlRange(SERIES), { floor: '5.42.3-1', last: '5.44.9', lines });
  assert.equal(perlRange(SERIES, [42, 44, 46]).last, '5.44.9');
  assert.equal(perlRange(perlSeries('5.42.3-1', [42, 44, 46]), [42, 44, 46]).last, '5.46.9');
  assert.equal(perlRange(perlSeries('5.42.3-1', [42, 44, 46])), null);
  const bad = [lines[0], lines.slice(0, -1).join(' || '), lines.filter((_, i) => i !== 3).join(' || '), [...lines, '>=5.46.0-1 <5.46.1'].join(' || '), [...lines, '*'].join(' || '), lines.join('||'), `${SERIES} `, pythonSeries('3.15.0-1'), '*', undefined];
  for (const b of bad) assert.equal(perlRange(b), null, String(b).slice(0, 60));
});

test('rangeAllowed: the perl series only for wasix-perl, only in the dependencies of wasix-autoconf and wasix-automake', () => {
  assert.deepEqual([...PERL_CONSUMERS], [AUTOCONF, '@ai-ecoverse/wasix-automake']);
  for (const name of PERL_CONSUMERS) {
    assert.equal(rangeAllowed({ name }, 'dependencies', PERL, SERIES), true, name);
    for (const field of ['peerDependencies', 'optionalDependencies']) assert.equal(rangeAllowed({ name }, field, PERL, SERIES), false, field);
    for (const spec of ['>=5.42.3-1 <5.42.4', '>=5.42.3-1 <5.46.0', '^5.42.3-1', '*', 'latest']) assert.equal(rangeAllowed({ name }, 'dependencies', PERL, spec), false, spec);
    assert.equal(rangeAllowed({ name }, 'dependencies', '@ai-ecoverse/wasix-m4', SERIES), false);
    assert.equal(rangeAllowed({ name }, 'dependencies', PYTHON, pythonSeries('3.15.0-1')), false);
  }
  for (const name of ['@ai-ecoverse/py-numpy', '@ai-ecoverse/wasm-git', 'wasix-autoconf']) assert.equal(rangeAllowed({ name }, 'dependencies', PERL, SERIES), false, name);
});

test('pinErrors, diff-published and the CLI accept the series and refuse a wider or a shorter one', () => {
  assert.deepEqual(pinErrors(autoconf(SERIES)), []);
  assert.deepEqual(pinErrors(autoconf('5.42.0-24')), []);
  assert.deepEqual(diffPackageJson({ ...autoconf('5.42.0-24'), version: '2.73.0-1' }, autoconf(SERIES)).errors, []);
  const work = mkdtempSync(join(tmpdir(), 'perl-series-'));
  try {
    const cli = (spec) => {
      const file = join(work, 'package.json');
      writeFileSync(file, JSON.stringify(autoconf(spec)));
      return spawnSync(process.execPath, [new URL('../check-exact-pins.mjs', import.meta.url).pathname, '--file', file], { encoding: 'utf8' });
    };
    assert.match(cli(SERIES).stdout, /check-exact-pins: PASS 1 package\.json/);
    for (const spec of ['>=5.42.3-1 <5.42.4', '>=5.42.3-1 <5.46.0', '*']) {
      const r = cli(spec);
      assert.equal(r.status, 1, spec);
      assert.match(r.stderr, /is not an exact version/, spec);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test('perl-range.mjs: what it probes, and what it refuses before it installs anything', () => {
  assert.deepEqual(perlProbes(SERIES), ['5.42.4-1', '5.42.9-1', '5.44.0-1', '5.44.9-1']);
  assert.deepEqual(perlProbes(perlSeries('5.44.8-1')), ['5.44.9-1']);
  assert.deepEqual(perlProbes('5.42.0-24'), []);
  assert.equal(rangeProblem('wasix-autoconf', SERIES, '5.42.3-1'), null);
  assert.equal(rangeProblem('wasix-autoconf', SERIES, '5.44.0-1'), null);
  assert.match(rangeProblem('wasix-autoconf', '5.42.0-24', '5.42.0-24'), /is "5\.42\.0-24", not perlSeries\(<floor>\)$/);
  assert.match(rangeProblem('wasix-autoconf', perlSeries('5.42.3-1', [42]), '5.42.3-1'), /range stops at 5\.42\.9; take perlSeries\('5\.42\.3-1'\), which goes on to 5\.44\.9$/);
  assert.match(rangeProblem('wasix-autoconf', SERIES, null), /needsInstall has no @ai-ecoverse\/wasix-perl@<version>$/);
  assert.match(rangeProblem('wasix-autoconf', SERIES, '5.42.0-24'), /needsInstall has @ai-ecoverse\/wasix-perl@5\.42\.0-24, outside the range from 5\.42\.3-1 to 5\.44\.9$/);
  assert.equal(newestFrom({ needsInstall: [`${PYTHON}@3.15.0-1`, `${PERL}@5.42.3-1`] }, PERL), '5.42.3-1');
});

test('npm: an exact perl pin needs a second perl beside a newer one; the series resolves one for every perl in it', () => {
  const work = mkdtempSync(join(tmpdir(), 'perl-series-'));
  const offline = ['--offline', '--cache', join(work, 'cache'), '--loglevel', 'error'];
  try {
    const pack = (manifest) => {
      const dir = mkdtempSync(join(work, 'ac-'));
      mkdirSync(join(dir, 'package'));
      writeFileSync(join(dir, 'package', 'package.json'), JSON.stringify(manifest));
      assert.equal(spawnSync('tar', ['czf', join(dir, 'p.tgz'), '-C', dir, 'package']).status, 0);
      return join(dir, 'p.tgz');
    };
    const lock = (tgz, perl) => lockFor(tgz, fakePython(perl, work, PERL), work, [], offline, PERL);
    assert.throws(() => lock(pack({ ...autoconf('5.42.0-24'), version: '2.73.0-1' }), '5.42.3-1'), /ENOTCACHED/);
    const tgz = pack(autoconf(SERIES));
    for (const perl of ['5.42.3-1', ...perlProbes(SERIES)]) assert.deepEqual(lockErrors(lock(tgz, perl), perl, PERL), [], perl);
    assert.throws(() => lock(tgz, '5.46.0-1'), /ENOTCACHED/);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  const nested = { packages: { [`node_modules/${PERL}`]: { version: '5.46.0-1' }, [`node_modules/${AUTOCONF}/node_modules/${PERL}`]: { version: '5.44.2-1' } } };
  assert.deepEqual(lockErrors(nested, '5.46.0-1', PERL), [`a second perl: node_modules/${AUTOCONF}/node_modules/${PERL} 5.44.2-1`]);
});
