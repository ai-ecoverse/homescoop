import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const build = readFileSync(new URL('../build.sh', import.meta.url), 'utf8');
const [, script] = /"\$HERE\/package\/package\.json" <<'EOF'\n([\s\S]*?)\nEOF\n/.exec(build);
const SHA = 'a'.repeat(64);
const row = (name, version) => `${name} ${version} pin wheel ${SHA} https://files.pythonhosted.org/packages/${name}-${version}-py3-none-any.whl`;

function check(t, { semver = '3.1.3', ahead = '3.1.3', theirs = '3.0.4', upstream = '3.0.4', six = '1.16.0', more = [] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'azure-cli-lock-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const files = {
    lock: ['# azure-cli 1.0.0', `# requirements ${SHA} https://example.org/requirements.txt`, ...(ahead ? [`# ahead semver ${ahead} upstream ${theirs}: a reason`] : []), ...more, row('semver', semver), row('six', six)],
    reqs: [`semver==${upstream}`, 'six==1.16.0'],
    manifest: ['{"dependencies":{}}'],
  };
  const paths = Object.fromEntries(Object.entries(files).map(([name, lines]) => {
    writeFileSync(join(dir, name), `${lines.join('\n')}\n`);
    return [name, join(dir, name)];
  }));
  const r = spawnSync('python3', ['-S', '-B', '-', paths.lock, paths.reqs, '1.0.0', SHA, paths.manifest], { input: script, encoding: 'utf8' });
  return { status: r.status, out: r.stdout + r.stderr };
}

test('semver may be ahead of the version upstream pins, and the build says so', (t) => {
  const r = check(t);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /semver 3\.1\.3, ahead of upstream's 3\.0\.4/);
});

test('the build stops when upstream moves its pin, catches up, or the lock has another version', (t) => {
  for (const change of [{ upstream: '3.0.5' }, { upstream: '3.1.3', theirs: '3.1.3' }, { upstream: '3.10.0', theirs: '3.10.0' }, { semver: '3.0.4' }]) {
    const r = check(t, change);
    assert.equal(r.status, 1, JSON.stringify(change) + r.out);
    assert.match(r.out, /upstream pins semver==.*run python3 packages\/azure-cli\/src\/lock\.py/);
  }
});

test('any other package has to be at upstream\'s pin', (t) => {
  assert.match(check(t, { six: '1.17.0' }).out, /upstream pins six==1\.16\.0, wheels\.lock has 1\.17\.0/);
  assert.match(check(t, { ahead: null }).out, /upstream pins semver==3\.0\.4, wheels\.lock has 3\.1\.3/);
});

test('every package that is ahead gets its own check', (t) => {
  const r = check(t, { six: '1.17.0', more: ['# ahead six 1.17.0 upstream 1.16.0: a reason'] });
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /semver 3\.1\.3, ahead of upstream's 3\.0\.4\n {2}six 1\.17\.0, ahead of upstream's 1\.16\.0/);
  assert.match(check(t, { six: '1.15.0', more: ['# ahead six 1.15.0 upstream 1.16.0: a reason'] }).out, /wheels\.lock has 1\.15\.0 and says 1\.15\.0 ahead of 1\.16\.0/);
});

function aheadOf(upstream, name = 'semver') {
  const lock = fileURLToPath(new URL('../src/lock.py', import.meta.url));
  const py = `import json, runpy, sys
print(json.dumps(runpy.run_path(sys.argv[1])["ahead_of"](json.loads(sys.argv[2]))))`;
  const r = spawnSync('python3', ['-B', '-c', py, lock, JSON.stringify(upstream ? { [name]: [name, '==', upstream] } : {})], { encoding: 'utf8' });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

test('lock.py stops once upstream pins our version or a later one', () => {
  for (const upstream of ['3.1.3', '3.2.0', '3.10.0']) {
    const r = aheadOf(upstream);
    assert.equal(r.status, 1, upstream);
    assert.match(r.stderr, new RegExp(`upstream pins semver ${upstream.replaceAll('.', '\\.')}, no longer behind 3\\.1\\.3; drop it from AHEAD`));
  }
});

test('lock.py takes ours while upstream is behind, and says so when upstream has no pin any more', () => {
  assert.deepEqual(JSON.parse(aheadOf('3.0.4').stdout), { semver: ['3.1.3', '3.0.4', 'CVE-2026-140095'] });
  assert.deepEqual(JSON.parse(aheadOf('2.8.0', 'urllib3').stdout).urllib3.slice(0, 2), ['2.8.1', '2.8.0']);
  assert.match(aheadOf('2.8.1', 'urllib3').stderr, /upstream pins urllib3 2\.8\.1, no longer behind 2\.8\.1; drop it from AHEAD/);
  const gone = aheadOf(null);
  assert.deepEqual([gone.status, JSON.parse(gone.stdout)], [0, {}]);
  assert.match(gone.stderr, /upstream no longer pins semver; drop it from AHEAD/);
});
