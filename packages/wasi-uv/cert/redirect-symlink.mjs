import { createHash } from 'node:crypto';
import { esc, pythonUnderTest } from './lib/version.mjs';
import { IDNA, WARNING, checkPrefix, checkSync } from './redirect.mjs';

const CRASH = /panicked|wasm trap|unreachable|RuntimeError/;
export const SINCE = '0.13.13';
export const UNTOUCHED = 'absent\nkept\n';

const show = (script, r) => `${script}: rc=${r.status}\nstdout=${r.stdout}\nstderr=${r.stderr}`;

export function checkLinkedPipInstall (assert, script, r, minor) {
  assert.doesNotMatch(r.stderr, CRASH, `${show(script, r)}\nuv's own output, not a crash`);
  assert.equal(r.status, 0, show(script, r));
  assert.match(r.stderr, WARNING, `${show(script, r)}\nuv warns that .venv redirect files are a preview feature`);
  assert.match(r.stderr, new RegExp(`^Using Python ${esc(minor)}\\.\\d+ environment at: \\S*/shared/env$`, 'm'), `${show(script, r)}\nlink/.venv is a symlink to ../shared/redirect, which names env: uv ${SINCE} resolves env from the redirect file's physical directory, shared/env; an older uv resolves it from the link's directory and takes link/env`);
  assert.match(r.stderr, /^ \+ idna==3\.20$/m, `${show(script, r)}\nidna is installed`);
}

export function untouchedScript (env) {
  return `${env}/bin/python -c 'import importlib.util as u; print("absent" if u.find_spec("idna") is None else "present")' && test -f ${env}/keep && echo kept`;
}

export function checkUntouched (assert, script, r, env) {
  assert.equal(r.status, 0, show(script, r));
  assert.equal(r.stdout, UNTOUCHED, `${show(script, r)}\n${env}, beside the .venv symlink, is not the redirect's environment: uv leaves it without idna and keeps its keep file`);
}

export function checkLink (assert, script, r, text) {
  assert.equal(r.status, 0, `${show(script, r)}\nthe .venv is still a symlink and its redirect file is still there`);
  assert.equal(r.stdout, text, `${show(script, r)}\nuv leaves the symlink and the redirect file as they were`);
}

export default async function (ctx) {
  const { run, write, read, assert } = ctx;
  const { minor } = await pythonUnderTest(read);
  const env = { UV_CONFIG_FILE: '/home/uvs.toml' };
  const sh = (script, cwd = '/home/uvs') => {
    console.log(`wasi-uv: ${cwd}$ ${script}`);
    return run(['bash', '-c', `unset VIRTUAL_ENV CONDA_PREFIX; ${script}`], { cwd, env });
  };
  const ok = async (script, cwd) => {
    const r = await sh(script, cwd);
    assert.equal(r.status, 0, show(script, r));
    return r;
  };

  await ok('mkdir -p /home/uvs/dists /home/uvs/link /home/uvs/app', '/home');
  const [name, sha, url] = IDNA;
  const res = await fetch(url);
  assert.ok(res.ok, `fetch ${name}: ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  assert.equal(createHash('sha256').update(bytes).digest('hex'), sha, `${name} sha256`);
  await write(`/home/uvs/dists/${name}.b64`, bytes.toString('base64'));
  await ok(`base64 -d ${name}.b64 > ${name} && rm ${name}.b64`, '/home/uvs/dists');
  await write('/home/uvs.toml', 'no-index = true\nfind-links = ["/home/uvs/dists"]\n');

  await ok('uv venv -q link/env && uv venv -q shared/env && touch link/env/keep');
  await write('/home/uvs/shared/redirect', 'env\n');
  await ok('ln -s ../shared/redirect link/.venv');
  const install = 'uv pip install idna';
  checkLinkedPipInstall(assert, install, await sh(install, '/home/uvs/link'), minor);
  const imported = "shared/env/bin/python -c 'import idna, os, sys; print(idna.__version__, os.path.realpath(sys.prefix))'";
  checkPrefix(assert, imported, await sh(imported), '/home/uvs/shared/env');
  const linkEnv = untouchedScript('link/env');
  checkUntouched(assert, linkEnv, await sh(linkEnv), 'link/env');
  const link = 'test -L link/.venv && readlink link/.venv && test -f shared/redirect && cat shared/redirect';
  checkLink(assert, link, await sh(link), '../shared/redirect\nenv\n');

  await ok('uv venv -q app/env && uv venv -q appshared/env && touch app/env/keep');
  await write('/home/uvs/app/pyproject.toml', `[project]\nname = "linked-redirect-app"\nversion = "0.1.0"\nrequires-python = ">=${minor}"\ndependencies = ["idna"]\n`);
  await write('/home/uvs/appshared/redirect', 'env\n');
  await ok('ln -s ../appshared/redirect app/.venv');
  const sync = 'uv sync';
  checkSync(assert, sync, await sh(sync, '/home/uvs/app'));
  const project = "uv run python -c 'import idna, os, sys; print(idna.__version__, os.path.realpath(sys.prefix))'";
  checkPrefix(assert, project, await sh(project, '/home/uvs/app'), '/home/uvs/appshared/env');
  const appEnv = untouchedScript('app/env');
  checkUntouched(assert, appEnv, await sh(appEnv), 'app/env');
  const appLink = 'test -L app/.venv && readlink app/.venv && test -f appshared/redirect && cat appshared/redirect';
  checkLink(assert, appLink, await sh(appLink), '../appshared/redirect\nenv\n');
  console.log(`redirect-symlink: a .venv symlink to a redirect file resolves the redirect's relative path from the file's own directory for uv pip, uv sync and uv run (since uv ${SINCE})`);
}
