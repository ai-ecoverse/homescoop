import { pythonUnderTest } from './lib/version.mjs';

const CRASH = /panicked|wasm trap|unreachable|RuntimeError/;
export const MAKE = [
  'import os, zipfile',
  "os.makedirs('dists', exist_ok=True)",
  "for name, needs in {'wants': 'Requires-Dist: needed\\n', 'needed': ''}.items():",
  "    info = f'{name}-1.0.dist-info'",
  '    files = {',
  "        f'{name}.py': f'NAME = {name!r}\\n',",
  "        f'{info}/METADATA': f'Metadata-Version: 2.1\\nName: {name}\\nVersion: 1.0\\n{needs}',",
  "        f'{info}/WHEEL': 'Wheel-Version: 1.0\\nRoot-Is-Purelib: true\\nTag: py3-none-any\\n',",
  '    }',
  "    files[f'{info}/RECORD'] = ''.join(f'{f},,\\n' for f in [*files, f'{info}/RECORD'])",
  "    with zipfile.ZipFile(f'dists/{name}-1.0-py3-none-any.whl', 'w') as z:",
  '        for f, text in files.items():',
  '            z.writestr(f, text)',
  '',
].join('\n');
export const STATE = [
  'import json, os, sys',
  'os.chdir(sys.argv[1])',
  "info = 'needed-1.0.dist-info'",
  "marked = sorted(d for d in os.listdir() if os.path.exists(d + '/REQUESTED'))",
  "state = {'marked': [d.split('-')[0] for d in marked]}",
  'if os.path.isdir(info):',
  "    state['files'] = sorted(info + '/' + f for f in os.listdir(info))",
  "    state['record'] = open(info + '/RECORD').read()",
  "    state['mode'] = oct(os.stat(info + '/RECORD').st_mode & 0o777)",
  "state['left'] = sorted(f for f in os.listdir() if f.startswith(('needed', 'wants')))",
  'print(json.dumps(state))',
  '',
].join('\n');
export const INFO = 'needed-1.0.dist-info';
export const DIRECT_ONLY = 'uv marks only the packages you asked for as REQUESTED since 0.14.0; an older uv marks every package';

const show = (script, r) => `${script}: rc=${r.status}\nstdout=${r.stdout}\nstderr=${r.stderr}`;

export function checkMarked (assert, state, want) {
  assert.deepEqual(state.marked, want, DIRECT_ONLY);
}

export function checkUpdate (assert, script, r) {
  assert.doesNotMatch(r.stderr, CRASH, `${show(script, r)}\nuv's own output, not a crash`);
  assert.equal(r.status, 0, `${show(script, r)}\nuv changes the marker of an installed package`);
  assert.doesNotMatch(r.stderr, /^(?:Installed|Uninstalled|Prepared) /m, `${show(script, r)}\nnothing is installed again`);
}

export function checkRecord (assert, state, before, requested) {
  const { files, record, mode } = state;
  const listed = record.split('\n').filter(Boolean).map((l) => l.slice(0, l.indexOf(','))).filter((f) => f.startsWith(`${INFO}/`)).sort();
  assert.deepEqual(listed, files, `RECORD lists the files of ${INFO}, and uv leaves no other file there:\n${record}`);
  assert.equal(files.includes(`${INFO}/REQUESTED`), requested, `${INFO} ${requested ? 'has' : 'has no'} REQUESTED: ${files.join(' ')}`);
  if (before) assert.equal(mode, before.mode, 'the new RECORD can be read by whoever could read the old one');
}

export default async function (ctx) {
  const { run, write, read, assert } = ctx;
  const { minor } = await pythonUnderTest(read);
  const sh = (script) => {
    console.log(`wasi-uv: /home/uvm$ ${script}`);
    return run(['bash', '-c', `unset VIRTUAL_ENV CONDA_PREFIX UV_CACHE_DIR; ${script}`], { cwd: '/home/uvm', env: { UV_CONFIG_FILE: '/home/uvm.toml' } });
  };
  const ok = async (script) => {
    const r = await sh(script);
    assert.equal(r.status, 0, show(script, r));
    return r;
  };

  assert.equal((await run(['mkdir', '-p', '/home/uvm'], { cwd: '/home' })).status, 0);
  await write('/home/uvm.toml', 'no-index = true\nfind-links = ["/home/uvm/dists"]\n');
  await write('/home/uvm/make.py', MAKE);
  await write('/home/uvm/state.py', STATE);
  await ok('python3 make.py');
  await ok('uv venv -q v');

  const look = async () => JSON.parse((await ok(`python3 state.py v/lib/python${minor}/site-packages`)).stdout);

  await ok('uv pip install --python v wants');
  const first = await look();
  checkMarked(assert, first, ['wants']);
  checkRecord(assert, first, null, false);

  const direct = 'uv pip install --python v needed';
  checkUpdate(assert, direct, await sh(direct));
  const second = await look();
  checkMarked(assert, second, ['needed', 'wants']);
  checkRecord(assert, second, first, true);

  const exact = 'uv pip install --python v --exact wants';
  checkUpdate(assert, exact, await sh(exact));
  const third = await look();
  checkMarked(assert, third, ['wants']);
  checkRecord(assert, third, first, false);

  checkUpdate(assert, direct, await sh(direct));
  await ok('uv pip uninstall --python v needed wants');
  assert.deepEqual((await look()).left, [], 'uv uninstalls from the RECORD it changed');
  console.log('requested: uv marks what you asked for, and adds or removes the mark on an installed package (since uv 0.14.0)');
}
