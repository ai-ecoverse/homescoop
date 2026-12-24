import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const INTEGRITY = {
  '2.4.9-18': 'sha512-Wpnig9MJNtjbEeBi+qpdGM1bB5qqOg+XGJl1HAE8CSRV6R50fwgKqoLAmKScA4X5mhr9U9sZxJRZRHa0HnlaFQ==',
  '2.5.25-1': 'sha512-WcSnIGOskVZWeciYURTIaoBPtsmWKpR/vWFq0dXZy7JqcsjHsCQ8phQ5UOp5TnFpfkfBTg9jAfkbItrg52UUbQ==',
};
export const PREVIOUS = Object.keys(INTEGRITY);
export const FILES = ['gpg', 'gpgv', 'gpg-agent', 'gpgconf', 'gpg-connect-agent'].map((n) => `bin/${n}.wasm`).concat('package.json');
const digest = (hash, encoding, bytes) => createHash(hash).update(bytes).digest(encoding);

function published(npmName, version) {
  const dir = mkdtempSync(join(tmpdir(), 'gnupg-old-'));
  try {
    const out = execFileSync('npm', ['pack', `${npmName}@${version}`, '--pack-destination', dir, '--json'], { encoding: 'utf8' });
    const tgz = join(dir, JSON.parse(out)[0].filename);
    const got = `sha512-${digest('sha512', 'base64', readFileSync(tgz))}`;
    if (got !== INTEGRITY[version]) throw new Error(`${npmName}@${version}: integrity ${got}`);
    execFileSync('tar', ['-xzf', tgz, '-C', dir]);
    return new Map(FILES.map((f) => [f, readFileSync(join(dir, 'package', f))]));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function versions({ run, write, read, assert, npmName }, version = '2.4.9-18') {
  const dir = `/node_modules/${npmName}`;
  const sys = async (...argv) => {
    const r = await run(argv, { cwd: '/' });
    assert.equal(r.status, 0, `${argv.join(' ')}: rc ${r.status} ${r.stdout}${r.stderr}`);
    return r.stdout;
  };
  const sums = async (from) => (await sys('sha256sum', ...FILES.map((f) => `${from}/${f}`))).trim().split('\n').map((l) => l.split(/\s/)[0]);
  const staged = { old: `/gnupg-cert/${version}`, now: '/gnupg-cert/now' };
  const old = published(npmName, version);
  const want = { old: FILES.map((f) => digest('sha256', 'hex', old.get(f))), now: await sums(dir) };
  await sys('mkdir', '-p', `${staged.old}/bin`, `${staged.now}/bin`);
  if ((await run(['test', '-e', `${staged.old}/package.json`], { cwd: '/' })).status) {
    for (const [f, bytes] of old) await write(`${staged.old}/${f}`, bytes);
  }
  for (const f of FILES) await sys('cp', `${dir}/${f}`, `${staged.now}/${f}`);
  for (const which of ['old', 'now']) assert.deepEqual(await sums(staged[which]), want[which], `${staged[which]} is complete`);
  const install = async (which) => {
    for (const f of FILES) {
      await sys('cp', `${staged[which]}/${f}`, `${dir}/${f}.update`);
      await sys('chmod', f === 'package.json' ? '644' : '755', `${dir}/${f}.update`);
      await sys('mv', '-f', `${dir}/${f}.update`, `${dir}/${f}`);
    }
    assert.deepEqual(await sums(dir), want[which], `${which === 'old' ? version : 'the new version'} is installed in place`);
  };
  const upstream = async (which) => JSON.parse(await read(`${staged[which]}/package.json`)).homescoop.upstream;
  return { upstream: await upstream('now'), oldUpstream: await upstream('old'), old: () => install('old'), now: () => install('now') };
}

export const accounts = async ({ addUser }, name) => {
  const user = await addUser({ name });
  return [{ name: 'root', home: '/root' }, { name, home: user?.home ?? `/home/${name}` }];
};

export const shell = ({ run, assert }, user, home) => {
  const sh = (script) => run(['bash', '-c', `export GNUPGHOME=${home}; ${script}`], { user: user.name, cwd: user.home });
  const ok = async (script) => {
    const r = await sh(script);
    assert.equal(r.status, 0, `${user.name}: ${script}: rc ${r.status}\n${r.stdout}${r.stderr}`);
    return r.stdout;
  };
  return { sh, ok };
};

export async function generateOld({ sh, ok }, command, curve) {
  if (curve !== 'ed448') return ok(command);
  for (let i = 0; i < 8; i++) {
    const r = await sh(command);
    if (r.status === 0) return r.stdout;
    if (!/No secret key/.test(r.stderr)) throw new Error(`${command}: rc ${r.status}\n${r.stderr}`);
  }
  throw new Error(`${command}: no key in 8 tries`);
}

export const AGENT_VERSION = `gpg-connect-agent --no-autostart 'GETINFO version' /bye`;

export const verified = (sig, file, ed448) => `[[ "$(gpg --batch --verify ${sig} ${file} 2>&1)" == *${ed448 ? '"using EDDSA key"*' : ''}"Good signature"* ]]`;

export const secrets = (colons) => {
  const keys = new Map();
  let have = false;
  for (const f of colons.split('\n').map((l) => l.split(':'))) {
    if (f[0] === 'sec' || f[0] === 'ssb') have = f[14] === '+';
    if (f[0] === 'grp') for (const grip of f[9].split(',')) keys.set(grip, have);
  }
  return keys;
};
