import { createHash } from 'node:crypto';
import { IDNA } from './redirect.mjs';

const CRASH = /panicked|wasm trap|unreachable|RuntimeError/;
export const SINCE = '0.13.14';
export const CONFIG = 'no-index = true\nfind-links = ["/home/uvk/dists"]\nfuture-setting = true\n\n[pip]\nfuture-pip = 1\n';
export const PROJECT_CACHE = '/home/uvk/project-cache';
export const PYPROJECT = `[project]\nname = "uvk"\nversion = "0.1.0"\ndependencies = []\n\n[tool.uv]\nunknown = "field"\ncache-dir = "${PROJECT_CACHE}"\n`;

const show = (script, r) => `${script}: rc=${r.status}\nstdout=${r.stdout}\nstderr=${r.stderr}`;
const ignoring = (key, file) => new RegExp(`^warning: Ignoring unknown setting \`${key.replaceAll('.', '\\.')}\` in \`(?:\\S*/)?${file.replaceAll('.', '\\.')}\`$`, 'm');

function notCrashed (assert, script, r) {
  assert.doesNotMatch(r.stderr, CRASH, `${show(script, r)}\nuv's own output, not a crash`);
}

export function checkConfigFile (assert, script, r) {
  notCrashed(assert, script, r);
  assert.equal(r.status, 0, `${show(script, r)}\nuv ${SINCE} warns about the unknown keys in UV_CONFIG_FILE and applies the rest of it; an older uv refuses the whole file (Failed to parse, unknown field)`);
  assert.match(r.stderr, ignoring('future-setting', 'uvk.toml'), `${show(script, r)}\nuv names the unknown top-level key and the file`);
  assert.match(r.stderr, ignoring('pip.future-pip', 'uvk.toml'), `${show(script, r)}\nuv names the unknown key in [pip] and the file`);
  assert.match(r.stderr, /^ \+ idna==3\.20$/m, `${show(script, r)}\nthe file's no-index and find-links still apply: idna 3.20 comes from the find-links`);
}

export function checkProjectCacheDir (assert, script, r) {
  notCrashed(assert, script, r);
  assert.equal(r.status, 0, show(script, r));
  assert.equal(r.stdout.trim(), PROJECT_CACHE, `${show(script, r)}\n[tool.uv]'s cache-dir applies next to an unknown key (uv ${SINCE}); an older uv drops the whole [tool.uv] table and prints its default cache`);
  assert.match(r.stderr, ignoring('tool.uv.unknown', 'pyproject.toml'), `${show(script, r)}\nuv names the unknown key and pyproject.toml`);
  assert.doesNotMatch(r.stderr, /Failed to parse/, `${show(script, r)}\nthe table is read, not skipped`);
}

export default async function (ctx) {
  const { run, write, assert } = ctx;
  const sh = (script, cwd = '/home/uvk', env = {}) => {
    console.log(`wasi-uv: ${cwd}$ ${script}`);
    return run(['bash', '-c', `unset VIRTUAL_ENV CONDA_PREFIX UV_CACHE_DIR UV_CONFIG_FILE; ${script}`], { cwd, env });
  };
  const ok = async (script, cwd) => {
    const r = await sh(script, cwd);
    assert.equal(r.status, 0, show(script, r));
    return r;
  };

  await ok('mkdir -p /home/uvk/dists /home/uvk/proj', '/home');
  const [name, sha, url] = IDNA;
  const res = await fetch(url);
  assert.ok(res.ok, `fetch ${name}: ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  assert.equal(createHash('sha256').update(bytes).digest('hex'), sha, `${name} sha256`);
  await write(`/home/uvk/dists/${name}.b64`, bytes.toString('base64'));
  await ok(`base64 -d ${name}.b64 > ${name} && rm ${name}.b64`, '/home/uvk/dists');
  await write('/home/uvk.toml', CONFIG);

  await ok('uv venv -q v');
  const install = 'UV_CONFIG_FILE=/home/uvk.toml uv pip install --python v idna';
  checkConfigFile(assert, install, await sh(install));
  const imported = "v/bin/python -c 'import idna; print(idna.__version__)'";
  assert.match((await ok(imported)).stdout, /^3\.20$/m, 'idna 3.20 imports from the venv');

  await write('/home/uvk/proj/pyproject.toml', PYPROJECT);
  const dir = 'uv cache dir';
  checkProjectCacheDir(assert, dir, await sh(dir, '/home/uvk/proj'));
  console.log(`settings: uv warns about unknown configuration keys and applies the rest (since uv ${SINCE})`);
}
