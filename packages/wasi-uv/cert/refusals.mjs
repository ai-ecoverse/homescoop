const CRASH = /panicked|wasm trap|unreachable|RuntimeError/;
export const SINCE = '0.13.14';
export const MAKE = [
  'import io, tarfile, zipfile',
  "with zipfile.ZipFile('norecord-0.1.0-py3-none-any.whl', 'w') as z:",
  "    z.writestr('norecord-0.1.0.dist-info/METADATA', 'Metadata-Version: 2.1\\nName: norecord\\nVersion: 0.1.0\\n')",
  "    z.writestr('norecord-0.1.0.dist-info/WHEEL', 'Wheel-Version: 1.0\\nRoot-Is-Purelib: true\\nTag: py3-none-any\\n')",
  "    z.writestr('norecord/__init__.py', '')",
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

export function checkNoRecord (assert, script, r) {
  refused(assert, script, r, 1, `a wheel without RECORD is a wheel format error, exit 1 since uv ${SINCE}; an older uv fails opening the missing file and exits 2`);
  assert.match(r.stderr, /The wheel is invalid: Missing `RECORD` file in `norecord-0\.1\.0\.dist-info`/, `${show(script, r)}\nuv names the wheel's missing RECORD`);
  assert.doesNotMatch(r.stderr, /^ \+ norecord/m, `${show(script, r)}\nnothing is installed`);
}

export function checkContiguous (assert, script, r) {
  refused(assert, script, r, 1, show(script, r));
  assert.match(r.stderr, /Failed to extract archive: contig @ file:\/\/\S*contig-0\.1\.0\.tar\.gz/, `${show(script, r)}\nthe sdist fails while it is extracted`);
  assert.match(r.stderr, /contiguous files \(typeflag '7'\) are not allowed/, `${show(script, r)}\nuv ${SINCE} refuses a tar member of type 7 (contiguous file); an older uv extracts it and goes on to the build backend`);
  assert.doesNotMatch(r.stderr, /build backend|nobackend/, `${show(script, r)}\nno build backend runs`);
}

export function checkScriptLock (assert, script, r) {
  refused(assert, script, r, 1, `--locked with no lockfile for the script is exit 1 since uv ${SINCE}; an older uv exits 2`);
  assert.match(r.stderr, /^error: Unable to find lockfile for Python script, but `--locked` was provided\. To create a lockfile, run `uv lock --script`\.$/m, show(script, r));
  assert.doesNotMatch(r.stdout, /^ran$/m, `${show(script, r)}\nthe script does not run`);
}

export function checkNotImported (assert, script, r) {
  assert.notEqual(r.status, 0, `${show(script, r)}\nthe refused packages are not in the venv`);
  assert.match(r.stderr, /ModuleNotFoundError: No module named 'norecord'/, show(script, r));
}

export default async function (ctx) {
  const { run, write, assert } = ctx;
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

  await ok('mkdir -p /home/uvq /tmp/uvq-none', '/home');
  await write('/home/uvq.toml', 'no-index = true\n');
  await write('/home/uvq/make.py', MAKE);
  await write('/home/uvq/s.py', SCRIPT);
  await ok('uv venv -q v');
  await ok('v/bin/python make.py && ls norecord-0.1.0-py3-none-any.whl contig-0.1.0.tar.gz');

  const lock = 'uv lock';
  checkNoProject(assert, lock, await sh(lock, '/tmp/uvq-none'));
  const wheel = 'uv pip install --python v ./norecord-0.1.0-py3-none-any.whl';
  checkNoRecord(assert, wheel, await sh(wheel));
  const sdist = 'uv pip install --python v --no-build-isolation ./contig-0.1.0.tar.gz';
  checkContiguous(assert, sdist, await sh(sdist));
  const imported = "v/bin/python -c 'import norecord'";
  checkNotImported(assert, imported, await sh(imported));
  const locked = 'uv run --locked --script s.py';
  checkScriptLock(assert, locked, await sh(locked));
  console.log(`refusals: uv's hint, exit codes and tar refusal for these errors (since uv ${SINCE})`);
}
