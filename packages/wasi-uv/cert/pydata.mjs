import { detached } from './lib/detached.mjs';
import { PATCH, message } from './lib/natives.mjs';
import { pythonUnderTest } from './lib/version.mjs';

const CRASH = /panicked|wasm trap|unreachable|RuntimeError/;
export const QUICK_S = 30;
export const BUDGET_S = 60;
export const MARKER = '/home/uvp/built';
export const CONFIG = 'no-index = true\nfind-links = ["/home/uvp/links"]\n';
export const PYPROJECT = (minor) => `[project]\nname = "app"\nversion = "0.1.0"\nrequires-python = ">=${minor}"\ndependencies = []\n`;

export const MAKE = String.raw`
import base64, hashlib, io, sys, tarfile, zipfile
tag = sys.argv[1]
backend = '''
def _ran(hook):
    with open('/home/uvp/built', 'a') as f:
        f.write(hook + '\\n')
    raise SystemExit('homescoop fake build backend ran ' + hook)
def get_requires_for_build_wheel(config_settings=None):
    _ran('get_requires_for_build_wheel')
def prepare_metadata_for_build_wheel(metadata_directory, config_settings=None):
    _ran('prepare_metadata_for_build_wheel')
def build_wheel(wheel_directory, config_settings=None, metadata_directory=None):
    _ran('build_wheel')
'''
def digest(data):
    return base64.urlsafe_b64encode(hashlib.sha256(data).digest()).rstrip(b'=').decode()
def wheel(name, version, files, requires=(), tags='py3-none-any'):
    info = f'{name}-{version}.dist-info'
    meta = f'Metadata-Version: 2.1\nName: {name}\nVersion: {version}\n' + ''.join(f'Requires-Dist: {r}\n' for r in requires)
    files = dict(files)
    files[f'{info}/METADATA'] = meta
    files[f'{info}/WHEEL'] = f'Wheel-Version: 1.0\nGenerator: homescoop\nRoot-Is-Purelib: true\nTag: {tags}\n'
    record = ''.join(f'{p},sha256={digest(d.encode())},{len(d.encode())}\n' for p, d in files.items()) + f'{info}/RECORD,,\n'
    with zipfile.ZipFile(f'links/{name}-{version}-{tags}.whl', 'w') as z:
        for p, d in files.items():
            z.writestr(p, d)
        z.writestr(f'{info}/RECORD', record)
def sdist(name, version):
    base = f'{name}-{version}'
    members = {
        'PKG-INFO': f'Metadata-Version: 2.1\nName: {name}\nVersion: {version}\n',
        'pyproject.toml': '[build-system]\nrequires = ["fakebuild"]\nbuild-backend = "fakebuild"\n',
    }
    with tarfile.open(f'links/{base}.tar.gz', 'w:gz', format=tarfile.PAX_FORMAT) as t:
        for p, d in members.items():
            info = tarfile.TarInfo(f'{base}/{p}')
            info.size = len(d.encode())
            info.mode = 0o644
            t.addfile(info, io.BytesIO(d.encode()))
wheel('fakebuild', '1.0', {'fakebuild.py': backend})
sdist('numpy', '2.3.5')
wheel('numpy', '2.3.5', {'numpy/__init__.py': ''}, tags=f'{tag}-{tag}-manylinux_2_28_x86_64')
sdist('scipy', '1.16.3')
wheel('purecalc', '1.0', {'purecalc.py': 'import scipy\n'}, requires=['scipy'])
wheel('purehello', '1.0', {'purehello.py': 'HELLO = "hello"\n'})
`;

export const REPORT = String.raw`
import json, os, sys
cache = sys.argv[1]
found = {'fakebuild': [], 'numpy': [], 'scipy': []}
for root, dirs, files in os.walk(cache):
    for n in dirs + files:
        if 'fakebuild' in n.lower():
            found['fakebuild'].append(os.path.join(root, n))
    if 'PKG-INFO' in files:
        with open(os.path.join(root, 'PKG-INFO')) as f:
            text = f.read()
        for name in ('numpy', 'scipy'):
            if f'Name: {name}\n' in text:
                found[name].append(root)
found['built'] = open('/home/uvp/built').read() if os.path.exists('/home/uvp/built') else ''
print(json.dumps(found))
`;

export const flat = (text) => text.replace(/^\s*cause:/gm, ' ').replace(/\s+/g, ' ').trim();
const show = (script, r) => `${script}: rc=${r.status}${r.seconds === undefined ? '' : ` in ${r.seconds} s`}\nstdout=${r.stdout}\nstderr=${r.stderr}`;

export function checkRefused (assert, script, r, name) {
  assert.doesNotMatch(r.stderr, CRASH, `${show(script, r)}\nuv's own error, not a crash`);
  assert.equal(r.status, 1, `${show(script, r)}\na refused build is a user error, exit 1`);
  assert.ok(flat(r.stderr).includes(flat(message(name))), `${show(script, r)}\nuv names ${name} and the homescoop build with the map's messageTemplate (${PATCH})`);
  assert.doesNotMatch(r.stderr, /build backend|fakebuild|Call to `/, `${show(script, r)}\nno build backend runs and no build dependency is installed`);
  assert.doesNotMatch(r.stderr, /^ \+ /m, `${show(script, r)}\nnothing is installed`);
  if (r.seconds !== undefined) assert.ok(r.seconds <= QUICK_S, `${show(script, r)}\nthe refusal comes within ${QUICK_S} s`);
}

export function checkIncluded (assert, script, r, name, version, by, byVersion) {
  const why = `\`${name}\` (v${version}) was included because \`${by}\` (v${byVersion}) depends on \`${name}\``;
  assert.ok(flat(r.stderr).includes(why), `${show(script, r)}\nuv says why ${name} was pulled in: ${why}`);
}

export function checkUnchanged (assert, toml, lock, pyproject) {
  assert.equal(toml, pyproject, `uv add puts pyproject.toml back when the sync is refused: ${toml}`);
  assert.doesNotMatch(lock || '', /name = "numpy"/, `no uv.lock keeps numpy: ${lock}`);
}

export function checkLocked (assert, lock) {
  assert.match(lock || '', /^name = "numpy"\nversion = "2\.3\.5"$/m, `uv lock still resolves numpy from its wheel's metadata, with nothing built: ${lock}`);
  assert.match(lock || '', /^sdist = \{ path = "[^"]*numpy-2\.3\.5\.tar\.gz"/m, `the lock keeps numpy's sdist for uv sync to refuse: ${lock}`);
}

export function checkPure (assert, script, r) {
  assert.equal(r.status, 0, show(script, r));
  assert.match(r.stderr, /^ \+ purehello==1\.0$/m, `${show(script, r)}\na pure-Python wheel still installs`);
}

export function checkNothingBuilt (assert, report) {
  const text = JSON.stringify(report);
  assert.equal(report.built, '', `no build hook of the fake backend ran (${MARKER}): ${text}`);
  assert.deepEqual(report.fakebuild, [], `the build dependency fakebuild was never fetched into uv's cache: ${text}`);
  assert.deepEqual(report.numpy, [], `numpy's sdist was not unpacked: the install refuses it before fetching it, as it would from PyPI (its metadata came from a wheel): ${text}`);
}

export default async function (ctx) {
  const { run, write, read, assert } = ctx;
  const python = await pythonUnderTest(read);
  const env = { UV_CONFIG_FILE: '/home/uvp.toml' };
  const sh = (script, cwd = '/home/uvp') => {
    console.log(`wasi-uv: ${cwd}$ ${script}`);
    return run(['bash', '-c', `unset VIRTUAL_ENV CONDA_PREFIX UV_CACHE_DIR; ${script}`], { cwd, env });
  };
  const ok = async (script, cwd) => {
    const r = await sh(script, cwd);
    assert.equal(r.status, 0, show(script, r));
    return r;
  };
  const timed = detached(ctx, { env, budgetMs: BUDGET_S * 1000, pollMs: 1000, root: '/home/uvp' });

  await ok(`rm -rf /home/uvp ${MARKER} && mkdir -p /home/uvp/links /home/uvp/app /home/uvp/synced`, '/home');
  await write('/home/uvp.toml', CONFIG);
  await write('/home/uvp/make.py', MAKE);
  await write('/home/uvp/report.py', REPORT);
  const tag = `cp${python.minor.replace('.', '')}`;
  await ok(`python3 make.py ${tag} && ls links`);
  await ok('uv venv -q v');

  const numpy = 'uv pip install --python v NumPy';
  checkRefused(assert, numpy, await timed(numpy, '/home/uvp'), 'numpy');

  const transitive = 'uv pip install --python v purecalc';
  const pulled = await timed(transitive, '/home/uvp');
  checkRefused(assert, transitive, pulled, 'scipy');
  checkIncluded(assert, transitive, pulled, 'scipy', '1.16.3', 'purecalc', '1.0');

  const pyproject = PYPROJECT(python.minor);
  await write('/home/uvp/app/pyproject.toml', pyproject);
  const add = 'uv add numpy';
  checkRefused(assert, add, await timed(add, '/home/uvp/app'), 'numpy');
  checkUnchanged(assert, await read('/home/uvp/app/pyproject.toml'), await read('/home/uvp/app/uv.lock'), pyproject);

  await write('/home/uvp/synced/pyproject.toml', pyproject.replace('name = "app"', 'name = "synced"'));
  await ok('uv add --frozen numpy && uv lock', '/home/uvp/synced');
  checkLocked(assert, await read('/home/uvp/synced/uv.lock'));
  const sync = 'uv sync';
  checkRefused(assert, sync, await timed(sync, '/home/uvp/synced'), 'numpy');

  const pure = 'uv pip install --python v purehello';
  checkPure(assert, pure, await sh(pure));
  assert.match((await ok("v/bin/python -c 'import purehello; print(purehello.HELLO)'")).stdout, /^hello$/m);
  const list = await ok('uv pip list --python v');
  assert.doesNotMatch(list.stdout, /^(?:numpy|scipy|purecalc)\s/m, `the refused installs left nothing in the venv: ${list.stdout}`);

  const report = await ok('python3 report.py "$(uv cache dir)"');
  checkNothingBuilt(assert, JSON.parse(report.stdout.trim().split('\n').pop()));
  console.log(`pydata: uv pip install NumPy, scipy via purecalc, uv add numpy and uv sync refused with the map's hint, nothing built (${PATCH})`);
}
