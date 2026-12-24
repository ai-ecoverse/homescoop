import { pythonUnderTest } from './lib/version.mjs';

const CRASH = /panicked|wasm trap|unreachable|RuntimeError/;
export const SINCE = '0.13.14';
export const MAKE = [
  'import io, tarfile',
  "with tarfile.open('contig-0.1.0.tar.gz', 'w:gz', format=tarfile.GNU_FORMAT) as t:",
  '    for name, data, kind in [',
  "        ('pyproject.toml', b'[build-system]\\nrequires = []\\nbuild-backend = \"nobackend\"\\n', tarfile.REGTYPE),",
  "        ('PKG-INFO', b'Metadata-Version: 2.1\\nName: contig\\nVersion: 0.1.0\\n', tarfile.REGTYPE),",
  "        ('data.txt', b'contiguous\\n', tarfile.CONTTYPE),",
  '    ]:',
  "        info = tarfile.TarInfo(f'contig-0.1.0/{name}')",
  '        info.type = kind',
  '        info.size = len(data)',
  '        info.mode = 0o644',
  '        t.addfile(info, io.BytesIO(data))',
  '',
].join('\n');
export const SCRIPT = '# /// script\n# dependencies = []\n# ///\nprint("ran")\n';
export const RAN = '/home/uvq/backend-ran';
export const MAKE_HASHED = [
  'import hashlib, io, tarfile',
  "backend = '\\n'.join([",
  "    'import os',",
  `    "open('${RAN}', 'w').close()",`,
  "    'def prepare_metadata_for_build_wheel(directory, config_settings=None):',",
  "    \"    os.mkdir(directory + '/hashed-0.1.0.dist-info')\",",
  "    \"    with open(directory + '/hashed-0.1.0.dist-info/METADATA', 'w') as f:\",",
  "    \"        f.write('Metadata-Version: 2.1\\\\nName: hashed\\\\nVersion: 0.1.0\\\\n')\",",
  "    \"    return 'hashed-0.1.0.dist-info'\",",
  "    '',",
  '])',
  "with tarfile.open('hashed-0.1.0.tar.gz', 'w:gz') as t:",
  '    for name, data in [',
  "        ('pyproject.toml', '[build-system]\\nrequires = []\\nbuild-backend = \"backend\"\\nbackend-path = [\".\"]\\n'),",
  "        ('PKG-INFO', 'Metadata-Version: 2.1\\nName: hashed\\nVersion: 0.1.0\\n'),",
  "        ('backend.py', backend),",
  '    ]:',
  "        info = tarfile.TarInfo(f'hashed-0.1.0/{name}')",
  '        info.size = len(data)',
  '        info.mode = 0o644',
  '        t.addfile(info, io.BytesIO(data.encode()))',
  "print(hashlib.sha256(open('hashed-0.1.0.tar.gz', 'rb').read()).hexdigest())",
  '',
].join('\n');
export const MAKE_SCRIPT_NAME = [
  'import zipfile',
  "info = 'plus-0.1.0.dist-info'",
  'files = {',
  "    'plus.py': 'def main():\\n    print(1)\\n',",
  "    f'{info}/METADATA': 'Metadata-Version: 2.1\\nName: plus\\nVersion: 0.1.0\\n',",
  "    f'{info}/WHEEL': 'Wheel-Version: 1.0\\nRoot-Is-Purelib: true\\nTag: py3-none-any\\n',",
  "    f'{info}/entry_points.txt': '[console_scripts]\\nplus+plus = plus:main\\n',",
  '}',
  "with zipfile.ZipFile('plus-0.1.0-py3-none-any.whl', 'w') as z:",
  '    for name, text in files.items():',
  '        z.writestr(name, text)',
  "    z.writestr(f'{info}/RECORD', ''.join(f'{name},,\\n' for name in [*files, f'{info}/RECORD']))",
  '',
].join('\n');
export const nested = (levels) => `nothing ; ${'('.repeat(levels)}python_version < '3'${')'.repeat(levels)}\n`;

const show = (script, r) => `${script}: rc=${r.status}\nstdout=${r.stdout}\nstderr=${r.stderr}`;

function refused (assert, script, r, rc, why) {
  assert.doesNotMatch(r.stderr, CRASH, `${show(script, r)}\nuv's own error, not a crash`);
  assert.equal(r.status, rc, `${show(script, r)}\n${why}`);
}

export function checkNoProject (assert, script, r) {
  refused(assert, script, r, 2, 'a project command with no pyproject.toml is a usage error (2)');
  assert.match(r.stderr, /^error: No `pyproject\.toml` found in current directory or any parent directory$/m, show(script, r));
  assert.match(r.stderr, /^hint: To create a project, run `uv init`\.$/m, `${show(script, r)}\nuv ${SINCE} suggests uv init; an older uv gives no hint`);
}

export function checkContiguous (assert, script, r) {
  refused(assert, script, r, 1, show(script, r));
  assert.match(r.stderr, /Failed to extract archive: contig @ file:\/\/\S*contig-0\.1\.0\.tar\.gz/, `${show(script, r)}\nthe sdist fails while it is extracted`);
  assert.match(r.stderr, /contiguous files \(typeflag '7'\) are not allowed/, `${show(script, r)}\nuv ${SINCE} refuses a tar member of type 7 (contiguous file); an older uv extracts it and goes on to the build backend`);
  assert.doesNotMatch(r.stderr, /build backend|nobackend/, `${show(script, r)}\nno build backend runs`);
}

export function checkScriptLock (assert, script, r) {
  refused(assert, script, r, 1, `--locked with no lockfile for the script is exit 1 since uv ${SINCE}; an older uv exits 2`);
  assert.match(r.stderr, /^error: Unable to find lockfile for Python script, but `--locked` was provided\.(?: |\n+hint: )To create a lockfile, run `uv lock --script`\.$/m, show(script, r));
  assert.doesNotMatch(r.stdout, /^ran$/m, `${show(script, r)}\nthe script does not run`);
}

export function checkAllExtras (assert, script, r) {
  refused(assert, script, r, 2, `--all-extras for a script is a usage error (2) since uv 0.13.17; an older uv panics`);
  assert.match(r.stderr, /^error: PEP 723 scripts do not support optional dependencies, but `--all-extras` was specified$/m, show(script, r));
}

export function checkWrongHash (assert, script, r, right) {
  refused(assert, script, r, 1, `uv lock compares a local archive with the sha256 in its file URL since uv 0.13.17; an older uv locks it unchecked`);
  assert.match(r.stderr, /Hash mismatch for `hashed @ file:\/\/\/home\/uvq\/hashed-0\.1\.0\.tar\.gz/, `${show(script, r)}\nuv names the archive`);
  assert.ok(r.stderr.includes(`sha256:${right}`), `${show(script, r)}\nuv prints the sha256 it computed`);
}

export function checkNestedMarker (assert, script, r) {
  refused(assert, script, r, 2, 'a marker with more than 32 nested parentheses is an error since uv 0.14.0; an older uv overflows its stack');
  assert.match(r.stderr, /Exceeded maximum marker nesting depth of 32/, show(script, r));
}

export function checkScriptName (assert, script, r) {
  refused(assert, script, r, 1, 'a console script with a + in its name is an error since uv 0.14.0; an older uv installs it');
  assert.match(r.stderr, /Invalid entry point name in \[console_scripts\]: "plus\+plus"/, show(script, r));
}

export function checkNothingInstalled (assert, script, r) {
  assert.equal(r.status, 0, show(script, r));
  assert.equal(r.stdout, '', `${show(script, r)}\nthe refused sdist is not in the venv`);
}

export default async function (ctx) {
  const { run, write, read, assert } = ctx;
  const { minor } = await pythonUnderTest(read);
  const env = { UV_CONFIG_FILE: '/home/uvq.toml' };
  const sh = (script, cwd = '/home/uvq') => {
    console.log(`wasi-uv: ${cwd}$ ${script}`);
    return run(['bash', '-c', `unset VIRTUAL_ENV CONDA_PREFIX UV_CACHE_DIR; ${script}`], { cwd, env });
  };
  const ok = async (script, cwd) => {
    const r = await sh(script, cwd);
    assert.equal(r.status, 0, show(script, r));
    return r;
  };

  await ok('mkdir -p /home/uvq/app /tmp/uvq-none', '/home');
  await write('/home/uvq.toml', 'no-index = true\n');
  await write('/home/uvq/make.py', MAKE);
  await write('/home/uvq/s.py', SCRIPT);
  await ok('uv venv -q v');
  await ok('v/bin/python make.py && ls contig-0.1.0.tar.gz');

  const lock = 'uv lock';
  checkNoProject(assert, lock, await sh(lock, '/tmp/uvq-none'));
  const sdist = 'uv pip install --python v --no-build-isolation ./contig-0.1.0.tar.gz';
  checkContiguous(assert, sdist, await sh(sdist));
  const list = 'uv pip list --python v';
  checkNothingInstalled(assert, list, await sh(list));
  const locked = 'uv run --locked --script s.py';
  checkScriptLock(assert, locked, await sh(locked));

  await write('/home/uvq/make-hashed.py', MAKE_HASHED);
  const right = (await ok('v/bin/python make-hashed.py')).stdout.trim();
  assert.match(right, /^[0-9a-f]{64}$/);
  const project = (hash) => write('/home/uvq/app/pyproject.toml', `[project]\nname = "app"\nversion = "0.1.0"\nrequires-python = ">=${minor}"\ndependencies = ["hashed @ file:///home/uvq/hashed-0.1.0.tar.gz#sha256=${hash}"]\n`);
  await project('0'.repeat(64));
  checkWrongHash(assert, lock, await sh(lock, '/home/uvq/app'), right);
  await ok(`test ! -e ${RAN} && test ! -e app/uv.lock`);
  await project(right);
  await ok(lock, '/home/uvq/app');
  const lockfile = await ok(`test -e ${RAN} && cat app/uv.lock`);
  assert.ok(lockfile.stdout.includes(`sha256:${right}`), `${lockfile.stdout}\nuv.lock records the archive's sha256`);

  const extras = 'uv export --script s.py --all-extras';
  checkAllExtras(assert, extras, await sh(extras));

  const compile = 'uv pip compile --no-header nested.txt';
  await write('/home/uvq/nested.txt', nested(32));
  await ok(compile);
  await write('/home/uvq/nested.txt', nested(20000));
  checkNestedMarker(assert, compile, await sh(compile));
  await write('/home/uvq/make-script-name.py', MAKE_SCRIPT_NAME);
  await ok('v/bin/python make-script-name.py');
  const plus = 'uv pip install --python v ./plus-0.1.0-py3-none-any.whl';
  checkScriptName(assert, plus, await sh(plus));
  checkNothingInstalled(assert, list, await sh(list));
  console.log(`refusals: uv's hint, exit codes and tar refusal for these errors (since uv ${SINCE}), and a script's --all-extras and a wrong sha256 of a local archive (since 0.13.17), a console script with a + in its name and deeply nested markers (since 0.14.0)`);
}
