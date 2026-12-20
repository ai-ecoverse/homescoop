import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cases, compare, expected, golden } from '../../packages/wasi-yq/test/goldens.mjs';
import { recipeVersion, versionStdout } from '../../packages/wasi-yq/cert/lib/version.mjs';

const fixture = new URL('../../packages/wasi-yq/test/fixtures/expected.json', import.meta.url);
const version = cases.find((c) => c.name === 'version');
const byName = (name) => cases.find((c) => c.name === name);
const field = (c) => (b) => b.slice(c.name.length + 2).split(' ')[0];

test('expected.json pins no yq version, so a Renovate bump needs no fixture edit', () => {
  const raw = readFileSync(fixture, 'utf8');
  assert.doesNotMatch(raw, /version v\d+\.\d+\.\d+/, 'expected.json pins a yq version');
  assert.equal(expected().version, undefined, 'expected.json has a version golden');
  for (const c of cases) if (!c.want) assert.ok(expected()[c.name], `${c.name}: no golden in expected.json`);
  assert.deepEqual(Object.keys(expected()).sort(), cases.filter((c) => !c.want).map((c) => c.name).sort());
});

test("the version case expects recipe.yaml's version", () => {
  assert.deepEqual(golden(version), { status: 0, stdout: versionStdout(recipeVersion()), stderr: '' });
  assert.deepEqual(compare(version, { status: 0, stdout: versionStdout(recipeVersion()), stderr: '' }), []);
});

test('NEGATIVE: a yq reporting another version fails the version case', () => {
  const want = recipeVersion();
  for (const wrong of ['4.54.3', `${want}0`, '5.0.0']) {
    const bad = compare(version, { status: 0, stdout: versionStdout(wrong), stderr: '' });
    assert.equal(bad.length, 1, wrong);
    assert.match(bad[0], /^version: stdout /);
  }
  assert.equal(compare(version, { status: 1, stdout: versionStdout(want), stderr: '' }).length, 1);
});

test('the goldens convert INI, CSV/TSV, properties, HCL and Lua (#1906)', () => {
  const want = {
    'ini to json': ['-p', 'ini', '-o', 'json'],
    'yaml to ini': ['-o', 'ini'],
    'csv to json': ['-p', 'csv', '-o', 'json'],
    'csv select': ['-p', 'csv', '-o', 'csv'],
    'tsv on stdin to yaml': ['-p', 'tsv', '-o', 'yaml'],
    'properties to json': ['-p', 'props', '-o', 'json'],
    'yaml to properties': ['-o', 'props'],
    'hcl to json': ['-p', 'hcl', '-o', 'json'],
    'yaml to hcl': ['-o', 'hcl'],
    'lua to json': ['-p', 'lua', '-o', 'json'],
    'yaml to lua': ['-o', 'lua'],
  };
  for (const [name, flags] of Object.entries(want)) {
    const c = byName(name);
    assert.ok(c, `${name}: no case`);
    assert.deepEqual(c.args.slice(0, flags.length), flags, name);
    const g = expected()[name];
    assert.equal(g.status, 0, name);
    assert.equal(g.stderr, '', name);
    assert.ok(g.stdout.length > 0, name);
  }
  assert.equal(JSON.parse(expected()['ini to json'].stdout).database.pool, '10');
  assert.equal(JSON.parse(expected()['csv to json'].stdout)[2].name, 'Lin, Jr.');
  assert.deepEqual(JSON.parse(expected()['properties to json'].stdout).server.hosts, ['a.example', 'b.example']);
  assert.equal(JSON.parse(expected()['hcl to json'].stdout).resource.aws_s3_bucket.logs.tags.team, 'platform');
  assert.deepEqual(JSON.parse(expected()['lua to json'].stdout).hosts, ['a.example', 'b.example']);
  assert.ok(expected()['yaml to lua'].stdout.startsWith('return {\n'));
  assert.ok(expected()['properties edit in place'].after.startsWith('# application settings\nserver.port = 9090\n'));
});

test('the goldens show load() and the security flags refusing (#1906)', () => {
  assert.deepEqual(byName('load with file ops disabled').args.slice(0, 1), ['--security-disable-file-ops']);
  assert.deepEqual(byName('env with env ops disabled').args.slice(0, 1), ['--security-disable-env-ops']);
  assert.ok(!byName('system disabled by default').args.some((a) => a.startsWith('--security')));
  assert.match(byName('system disabled by default').args.join(' '), /system\(/);
  assert.ok(expected().load.stdout.includes('extra:\n  server:\n    hosts: [b.example, c.example]\n'));
  for (const [name, text] of [['load with file ops disabled', /file operations .*disabled/], ['env with env ops disabled', /env operations .*disabled/], ['system disabled by default', /system operations .*disabled/]]) {
    const g = expected()[name];
    assert.equal(g.status, 1, name);
    assert.equal(g.stdout, '', name);
    assert.match(g.stderr, text, name);
  }
});

test('NEGATIVE: a yq that ignores --security-disable-file-ops fails the row', () => {
  const c = byName('load with file ops disabled');
  const bad = compare(c, { status: 0, stdout: expected().load.stdout, stderr: '' });
  assert.deepEqual(bad.map(field(c)), ['status', 'stdout', 'stderr']);
});

test('NEGATIVE: a yq that runs system() by default fails the row', () => {
  const c = byName('system disabled by default');
  const bad = compare(c, { status: 0, stdout: 'out: hi\n', stderr: '' });
  assert.deepEqual(bad.map(field(c)), ['status', 'stdout', 'stderr']);
});
