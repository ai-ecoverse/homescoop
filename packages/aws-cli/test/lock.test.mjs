import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const build = readFileSync(new URL('../build.sh', import.meta.url), 'utf8');
const [, script] = /"\$LOCK" "\$LIST" "\$\{AHEAD\[\*\]\}" "\$\{NATIVE\[@\]\}" <<'EOF'\n([\s\S]*?)\nEOF\n/.exec(build);
const ahead = /^AHEAD=\((.*)\)$/m.exec(build)[1];
const hash = (c) => c.repeat(64);
const LOCK = { docutils: '0.19', six: '1.17.0', urllib3: '2.6.3', awscrt: '0.38.1' };

function check(t, wheels, hashes = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'aws-cli-lock-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'lock.txt'), Object.entries(LOCK).map(([n, v]) => `${n}==${v} \\\n    --hash=sha256:${hash('a')} \\\n    --hash=sha256:${hash('b')}\n`).join(''));
  const have = { docutils: '0.19', six: '1.17.0', urllib3: '2.6.3', ...wheels };
  writeFileSync(join(dir, 'list.txt'), Object.entries(have).map(([n, v]) => `${n} https://example.org/${n}-${v}-py3-none-any.whl ${hash(hashes[n] ?? 'a')}\n`).join(''));
  const r = spawnSync('python3', ['-S', '-B', '-', join(dir, 'lock.txt'), join(dir, 'list.txt'), ahead, 'awscrt'], { input: script, encoding: 'utf8' });
  return { status: r.status, out: r.stdout + r.stderr };
}

test('urllib3 and docutils may be ahead of AWS\'s lock, and the build says so', (t) => {
  const r = check(t, { urllib3: '2.10.0', docutils: '0.23.1' }, { urllib3: 'c', docutils: 'c' });
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /urllib3 2\.10\.0, ahead of the lock's 2\.6\.3/);
  assert.match(r.out, /docutils 0\.23\.1, ahead of the lock's 0\.19/);
});

test('they may not fall behind the lock, and at its version they need its hash', (t) => {
  const behind = check(t, { urllib3: '2.6.2' });
  assert.equal(behind.status, 1, behind.out);
  assert.match(behind.out, /sources\.urllib3 is urllib3 2\.6\.2, the lock pins 2\.6\.3/);
  assert.match(check(t, {}, { urllib3: 'c' }).out, /sources\.urllib3 sha256 c{64} is not one the lock pins/);
  assert.equal(check(t, {}).status, 0);
});

test('a version that is not plain numbers is named like any other mismatch, without a traceback', (t) => {
  for (const version of ['0.23.1.post1', '0.24rc1']) {
    const r = check(t, { docutils: version }, { docutils: 'c' });
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /don't match lock\.txt:\n {2}sources\.docutils is docutils 0\.\S+, the lock pins 0\.19\n/);
    assert.ok(r.out.includes(`docutils ${version},`), r.out);
    assert.doesNotMatch(r.out, /Traceback/);
  }
});

test('every other wheel has to be the lock\'s', (t) => {
  const r = check(t, { six: '1.18.0' });
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /sources\.six is six 1\.18\.0, the lock pins 1\.17\.0/);
});
