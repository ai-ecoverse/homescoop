import { pythonUnderTest } from './lib/version.mjs';

const CRASH = /panicked|wasm trap|unreachable|RuntimeError/;
export const INFO = 'norecord-0.1.0.dist-info';
export const FILES = {
  [`${INFO}/METADATA`]: 'Metadata-Version: 2.1\nName: norecord\nVersion: 0.1.0\n',
  [`${INFO}/WHEEL`]: 'Wheel-Version: 1.0\nRoot-Is-Purelib: true\nTag: py3-none-any\n',
  'norecord/__init__.py': 'VALUE = 42\n',
  'norecord/data/notes.txt': 'no RECORD names this file\n',
};
export const MAKE = [
  'import json, zipfile',
  "files = json.load(open('files.json'))",
  "with zipfile.ZipFile('norecord-0.1.0-py3-none-any.whl', 'w') as z:",
  '    for name, text in files.items():',
  '        z.writestr(name, text)',
  '',
].join('\n');

const show = (script, r) => `${script}: rc=${r.status}\nstdout=${r.stdout}\nstderr=${r.stderr}`;

function passed (assert, script, r, why) {
  assert.doesNotMatch(r.stderr, CRASH, `${show(script, r)}\nuv's own output, not a crash`);
  assert.equal(r.status, 0, `${show(script, r)}\n${why}`);
}

export function checkInstall (assert, script, r) {
  passed(assert, script, r, 'a wheel without RECORD installs since uv 0.13.16; an older uv refuses it');
  assert.match(r.stderr, /^ \+ norecord==0\.1\.0/m, `${show(script, r)}\nnorecord is installed`);
}

export function checkRecord (assert, script, r) {
  passed(assert, script, r, 'uv writes the RECORD the wheel lacks');
  const lines = r.stdout.split('\n');
  for (const [name, text] of Object.entries(FILES)) {
    assert.ok(lines.includes(`${name},,${text.length}`), `${show(script, r)}\nRECORD lists ${name} and its size`);
  }
  assert.ok(lines.includes(`${INFO}/RECORD,,`), `${show(script, r)}\nRECORD lists itself`);
}

export function checkUninstall (assert, script, r, left) {
  passed(assert, script, r, 'uv uninstalls from the RECORD it wrote');
  assert.match(r.stderr, /^ - norecord==0\.1\.0/m, `${show(script, r)}\nnorecord is uninstalled`);
  assert.doesNotMatch(left, /norecord/, `${left}\nno file of norecord is left in site-packages`);
}

export default async function (ctx) {
  const { run, write, read, assert } = ctx;
  const { minor } = await pythonUnderTest(read);
  const env = { UV_CONFIG_FILE: '/home/uvw.toml' };
  const sh = (script, cwd = '/home/uvw') => {
    console.log(`wasi-uv: ${cwd}$ ${script}`);
    return run(['bash', '-c', `unset VIRTUAL_ENV CONDA_PREFIX UV_CACHE_DIR; ${script}`], { cwd, env });
  };
  const ok = async (script, cwd) => {
    const r = await sh(script, cwd);
    assert.equal(r.status, 0, show(script, r));
    return r;
  };

  await ok('mkdir -p /home/uvw', '/home');
  await write('/home/uvw.toml', 'no-index = true\n');
  await write('/home/uvw/files.json', JSON.stringify(FILES));
  await write('/home/uvw/make.py', MAKE);
  await ok('uv venv -q v');
  await ok('v/bin/python make.py');

  const site = `v/lib/python${minor}/site-packages`;
  const install = 'uv pip install --python v ./norecord-0.1.0-py3-none-any.whl';
  checkInstall(assert, install, await sh(install));
  const imported = await ok("v/bin/python -c 'import norecord; print(norecord.VALUE)'");
  assert.equal(imported.stdout, '42\n', 'norecord imports from the venv');
  const record = `cat ${site}/${INFO}/RECORD`;
  checkRecord(assert, record, await sh(record));
  const uninstall = 'uv pip uninstall --python v norecord';
  const removed = await sh(uninstall);
  checkUninstall(assert, uninstall, removed, (await ok(`ls ${site}`)).stdout);
  console.log('norecord: uv installs a wheel without RECORD, writes one and uninstalls from it');
}
