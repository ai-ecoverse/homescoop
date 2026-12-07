import { PYTHON, pythonPin, pythonRelease, pythonUnderTest } from './lib/version.mjs';

const CRASH = /panicked|wasm trap|unreachable|RuntimeError/;
const show = (script, r) => `${script}: rc=${r.status}\nstdout=${r.stdout}\nstderr=${r.stderr}`;

export function checkPin (assert, manifest, installed) {
  const pin = pythonPin(manifest);
  assert.equal(installed.version, pin, `${manifest.name}@${manifest.version} pins ${PYTHON} ${pin}, but the python beside it is ${installed.version}: npm nests ${pin} under uv, a second python next to the catalog's (homescoop#2431)`);
  return pythonRelease(pin);
}

export function checkFind (assert, script, r, release) {
  assert.doesNotMatch(r.stderr, CRASH, `${show(script, r)}\nuv's own output, not a crash`);
  assert.equal(r.status, 0, show(script, r));
  assert.match(r.stdout, /^\/usr\/bin\/python3?$/m, `${show(script, r)}\nuv finds wasix-python on PATH`);
  const listed = [...new Set(r.stdout.match(/cpython-\S+/g) || [])];
  assert.deepEqual(listed, [`cpython-${release.patch}-wasi-wasm32-none`], `${show(script, r)}\nuv lists CPython ${release.patch} (${PYTHON} ${release.version}) and no other python`);
}

export function checkRuns (assert, script, r, release) {
  assert.doesNotMatch(r.stderr, CRASH, `${show(script, r)}\nuv's own output, not a crash`);
  assert.equal(r.status, 0, show(script, r));
  assert.equal(r.stdout.trim().split('\n').pop(), release.patch, `${show(script, r)}\nuv run's python is CPython ${release.patch}`);
}

export default async function (ctx) {
  const { run, read, assert, npmName } = ctx;
  const env = { UV_NO_PROGRESS: '1', UV_CACHE_DIR: '/tmp/uvpy-cache' };
  const sh = (script) => {
    console.log(`wasi-uv: /home$ ${script}`);
    return run(['bash', '-c', script], { cwd: '/home', env });
  };
  const manifest = JSON.parse(await read(`/node_modules/${npmName}/package.json`));
  const release = checkPin(assert, manifest, await pythonUnderTest(read));
  const find = 'uv python find && uv python list --only-installed';
  checkFind(assert, find, await sh(find), release);
  const version = "uv run --no-project python -c 'import platform; print(platform.python_version())'";
  checkRuns(assert, version, await sh(version), release);
  console.log(`python: ${manifest.name} ${manifest.version} pins ${PYTHON} ${release.version}, the python beside it, and uv finds and runs CPython ${release.patch}`);
}
