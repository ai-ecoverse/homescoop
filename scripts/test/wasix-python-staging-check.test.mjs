import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CHECK = join(ROOT, 'packages/wasix-python/test/staging-check.py');
const PIPZIP = 'lib/python3.15/site-packages/pip-26.3.zip';
const MEMBER = 'pip/_vendor/platformdirs/macos.py';
const MACOS = `${PIPZIP}/${MEMBER}`;
const LINE = '    (?P<prefix>.+)                 # $HOMEBREW_PREFIX, such as /opt/homebrew or /usr/local\n';
const PIP_26_3 = `_HOMEBREW_PREFIX_RE = re.compile(\n    r"""\n${LINE}    /opt/python[^/]*\n    """,\n    re.VERBOSE,\n)\n`;

function stage(t, files) {
  const dest = mkdtempSync(join(tmpdir(), 'homescoop-staging-check-'));
  t.after(() => rmSync(dest, { recursive: true, force: true }));
  mkdirSync(join(dest, 'lib/python3.15/site-packages'), { recursive: true });
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dest, rel)), { recursive: true });
    writeFileSync(join(dest, rel), body);
  }
  return dest;
}

function check(dest) {
  return spawnSync('python3', [CHECK, dest], { env: { PATH: process.env.PATH, HOME: join(dest, 'no-home') }, encoding: 'utf8' });
}

test("pip 26.3's vendored platformdirs comment naming /opt/homebrew passes staging-check, in site-packages/pip-26.3.zip", (t) => {
  const dest = stage(t, {});
  zipInto(dest, PIPZIP, { [MEMBER]: PIP_26_3 });
  const r = check(dest);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^staging-check: no native binaries, host paths or platform wheels$/m);
});

test('the same comment in any other file still fails staging-check', (t) => {
  for (const rel of ['lib/python3.15/site-packages/other.py', 'lib/python3.15/site-packages/pip/_vendor/platformdirs/unix.py', 'lib/python3.15/platformdirs/macos.py', `x/${MACOS}`, `lib/python3.15/site-packages/${MEMBER}`]) {
    const r = check(stage(t, { [rel]: PIP_26_3 }));
    assert.notEqual(r.status, 0, `${rel}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, new RegExp(`host path /opt/homebrew in .*/${rel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}: `));
    assert.match(r.stderr, /staging-check: 1 host artefacts/);
  }
});

test('in that file, /opt/homebrew outside the exact comment still fails', (t) => {
  for (const body of [`${PIP_26_3}PREFIX = "/opt/homebrew"\n`, `PREFIX = "/opt/homebrew/bin"\n${PIP_26_3}`, PIP_26_3.replace('such as /opt/homebrew or', 'such as /opt/homebrew/x or'), '# such as /opt/homebrew or /usr/local\n']) {
    const dest = stage(t, {});
    zipInto(dest, PIPZIP, { [MEMBER]: body });
    const r = check(dest);
    assert.notEqual(r.status, 0, `${JSON.stringify(body)}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /host path \/opt\/homebrew in .*platformdirs\/macos\.py: /);
  }
});

test("another host path in that file's comment line is not excused", (t) => {
  const dest = stage(t, {});
  zipInto(dest, PIPZIP, { [MEMBER]: PIP_26_3 });
  const r = spawnSync('python3', [CHECK, dest], { env: { PATH: process.env.PATH, HOME: join(dest, 'no-home'), RUNNER_TEMP: '/usr/local' }, encoding: 'utf8' });
  assert.notEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stderr, /host path \/usr\/local in .*platformdirs\/macos\.py: /);
});

function zipInto(dest, rel, members) {
  const r = spawnSync('python3', ['-c', 'import json, sys, zipfile\nwith zipfile.ZipFile(sys.argv[1], "w") as z:\n    for n, b in json.loads(sys.argv[2]).items(): z.writestr(n, b)', join(dest, rel), JSON.stringify(members)], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
}

test('staging-check looks inside lib/python315.zip: a host path in a member fails, the sysconfig records are exempt there too', (t) => {
  const dest = stage(t, {});
  zipInto(dest, 'lib/python315.zip', { 'json/__init__.py': 'X = 1\n', '_sysconfigdata__wasi_wasm32-wasix.py': "build_time_vars = {'CC': '/opt/homebrew/bin/clang'}\n" });
  const ok = check(dest);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  zipInto(dest, 'lib/python315.zip', { 'json/__init__.py': 'PREFIX = "/opt/homebrew"\n', 'x/native.so': '\x7fELF' });
  const r = check(dest);
  assert.notEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stderr, /host path \/opt\/homebrew in .*lib\/python315\.zip\/json\/__init__\.py: /);
  assert.match(r.stderr, /native binary: .*lib\/python315\.zip\/x\/native\.so/);
  assert.match(r.stderr, /non-wasm shared object: .*lib\/python315\.zip\/x\/native\.so/);
  assert.match(r.stderr, /staging-check: 3 host artefacts/);
});
