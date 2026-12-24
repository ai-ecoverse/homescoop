import { esc, pythonUnderTest } from './lib/version.mjs';

const CRASH = /panicked|wasm trap|unreachable|RuntimeError/;
export const SINCE = '0.13.17';
export const FEATURE = '--preview-features centralized-project-envs';
export const CURRENT = 'for f in cache/environments-*/central-current-*; do test -L "$f" && readlink "$f"; done';

const show = (script, r) => `${script}: rc=${r.status}\nstdout=${r.stdout}\nstderr=${r.stderr}`;

function passed (assert, script, r, why) {
  assert.doesNotMatch(r.stderr, CRASH, `${show(script, r)}\nuv's own output, not a crash`);
  assert.equal(r.status, 0, `${show(script, r)}\n${why}`);
}

export function checkCurrent (assert, script, r, minor) {
  passed(assert, script, r, `uv ${SINCE} records a project's environment in the cache as a symlink; an older uv keeps no record`);
  const name = r.stdout.trim();
  assert.match(name, new RegExp(`^central-cp${esc(minor)}\\.\\d+-[0-9a-f]+$`), `${show(script, r)}\nthe symlink names the environment beside it`);
  return name;
}

export function checkFound (assert, script, r, name) {
  passed(assert, script, r, 'uv python find reads that record');
  assert.match(r.stdout.trim(), new RegExp(`^/home/uvc/cache/environments-v\\d+/${esc(name)}/bin/python3?$`), `${show(script, r)}\nwithout a .venv, uv python find gives the project's environment in the cache`);
}

export function checkReused (assert, script, r) {
  passed(assert, script, r, 'uv sync works without the .venv');
  assert.doesNotMatch(r.stderr, /^(?:Creating|Removed) virtual environment/m, `${show(script, r)}\nuv sync takes the recorded environment`);
}

export function checkLink (assert, script, r, name) {
  passed(assert, script, r, '.venv is a symlink');
  assert.match(r.stdout.trim(), new RegExp(`^/home/uvc/cache/environments-v\\d+/${esc(name)}$`), `${show(script, r)}\n.venv leads to the recorded environment`);
}

export default async function (ctx) {
  const { run, write, read, assert } = ctx;
  const { minor } = await pythonUnderTest(read);
  const env = { UV_CONFIG_FILE: '/home/uvc.toml', UV_CACHE_DIR: '/home/uvc/cache' };
  const sh = (script, cwd = '/home/uvc/app') => {
    console.log(`wasi-uv: ${cwd}$ ${script}`);
    return run(['bash', '-c', `unset VIRTUAL_ENV CONDA_PREFIX; ${script}`], { cwd, env });
  };
  const ok = async (script, cwd) => {
    const r = await sh(script, cwd);
    assert.equal(r.status, 0, show(script, r));
    return r;
  };

  await ok('mkdir -p /home/uvc/app', '/home');
  await write('/home/uvc.toml', 'no-index = true\n');
  await write('/home/uvc/app/pyproject.toml', `[project]\nname = "central"\nversion = "0.1.0"\nrequires-python = ">=${minor}"\ndependencies = []\n`);

  const sync = `uv sync ${FEATURE}`;
  await ok(sync);
  const name = checkCurrent(assert, CURRENT, await sh(CURRENT, '/home/uvc'), minor);
  const link = 'test -L .venv && realpath .venv';
  checkLink(assert, link, await sh(link), name);

  await ok('rm .venv');
  const find = `uv python find ${FEATURE}`;
  checkFound(assert, find, await sh(find), name);
  checkReused(assert, sync, await sh(sync));
  checkLink(assert, link, await sh(link), name);
  console.log(`centralized: uv keeps a project's environment in the cache and finds it through a symlink there (since uv ${SINCE})`);
}
