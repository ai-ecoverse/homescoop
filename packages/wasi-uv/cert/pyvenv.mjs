import { esc, pythonUnderTest } from './lib/version.mjs';

const CRASH = /panicked|wasm trap|unreachable|RuntimeError/;
export const VENV = '/home/uvv/p/.venv';
export const PROBE = 'import json, site, sys\nprint(json.dumps([sys.prefix, sys.prefix != sys.base_prefix, site.getsitepackages()]))\n';
export const DROP = `path = '${VENV}/pyvenv.cfg'\nlines = [l for l in open(path) if not l.startswith('python-version')]\nopen(path, 'w').writelines(lines)\nopen('${VENV}/keep', 'w').close()\n`;

const show = (script, r) => `${script}: rc=${r.status}\nstdout=${r.stdout}\nstderr=${r.stderr}`;

export function checkField (assert, cfg, python) {
  const lines = cfg.split('\n').filter((l) => l.startsWith('python-version'));
  assert.deepEqual(lines, [`python-version = ${python.minor}`], `pyvenv.cfg:\n${cfg}\nPEP 838's python-version, the major and minor version, is there since uv 0.13.16; an older uv writes none`);
  assert.match(cfg, new RegExp(`^version_info = ${esc(python.patch)}$`, 'm'), `pyvenv.cfg:\n${cfg}\nversion_info keeps the full version`);
}

export function checkPython (assert, script, r, python) {
  assert.doesNotMatch(r.stderr, CRASH, `${show(script, r)}\nnot a crash`);
  assert.equal(r.status, 0, show(script, r));
  assert.deepEqual(JSON.parse(r.stdout), [VENV, true, [`${VENV}/lib/python${python.minor}/site-packages`]], `${show(script, r)}\npython runs in the environment and sees only its site-packages`);
}

export function checkKept (assert, script, r, keep) {
  assert.doesNotMatch(r.stderr, CRASH, `${show(script, r)}\nuv's own output, not a crash`);
  assert.equal(r.status, 0, show(script, r));
  assert.doesNotMatch(r.stderr, /(?:Creating|Removed) virtual environment/, `${show(script, r)}\nuv keeps the environment`);
  assert.equal(keep, 0, `${show(script, r)}\nthe environment's keep file is still there`);
}

export default async function (ctx) {
  const { run, write, read, assert } = ctx;
  const python = await pythonUnderTest(read);
  const cwd = '/home/uvv/p';
  const sh = (script) => {
    console.log(`wasi-uv: ${cwd}$ ${script}`);
    return run(['bash', '-c', `unset VIRTUAL_ENV CONDA_PREFIX UV_CACHE_DIR; ${script}`], { cwd, env: { UV_CONFIG_FILE: '/home/uvv.toml' } });
  };
  const ok = async (script) => {
    const r = await sh(script);
    assert.equal(r.status, 0, show(script, r));
    return r;
  };

  assert.equal((await run(['mkdir', '-p', cwd], { cwd: '/home' })).status, 0);
  await write('/home/uvv.toml', 'no-index = true\n');
  await write(`${cwd}/pyproject.toml`, `[project]\nname = "p"\nversion = "0.1.0"\nrequires-python = ">=${python.minor}"\ndependencies = []\n`);
  await write(`${cwd}/probe.py`, PROBE);
  await write(`${cwd}/drop.py`, DROP);

  const probes = ['.venv/bin/python probe.py', 'uv run python probe.py'];
  await ok('uv sync');
  checkField(assert, (await ok('cat .venv/pyvenv.cfg')).stdout, python);
  for (const probe of probes) checkPython(assert, probe, await sh(probe), python);

  await ok('.venv/bin/python drop.py');
  assert.doesNotMatch((await ok('cat .venv/pyvenv.cfg')).stdout, /python-version/, 'the pyvenv.cfg an older uv wrote has no python-version');
  const sync = 'uv sync';
  const synced = await sh(sync);
  checkKept(assert, sync, synced, (await sh('test -f .venv/keep')).status);
  for (const probe of probes) checkPython(assert, probe, await sh(probe), python);
  console.log(`pyvenv: uv writes python-version = ${python.minor}, python and uv read the environment, and uv keeps one without it`);
}
