import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const OLD = {
  version: '2.4.9-18',
  integrity: 'sha512-Wpnig9MJNtjbEeBi+qpdGM1bB5qqOg+XGJl1HAE8CSRV6R50fwgKqoLAmKScA4X5mhr9U9sZxJRZRHa0HnlaFQ==',
};
const FILES = ['gpg', 'gpgv', 'gpg-agent', 'gpgconf', 'gpg-connect-agent'].map((n) => `bin/${n}.wasm`).concat('package.json');
const digest = (hash, encoding, bytes) => createHash(hash).update(bytes).digest(encoding);

function published(npmName) {
  const dir = mkdtempSync(join(tmpdir(), 'gnupg-old-'));
  try {
    const out = execFileSync('npm', ['pack', `${npmName}@${OLD.version}`, '--pack-destination', dir, '--json'], { encoding: 'utf8' });
    const tgz = join(dir, JSON.parse(out)[0].filename);
    const got = `sha512-${digest('sha512', 'base64', readFileSync(tgz))}`;
    if (got !== OLD.integrity) throw new Error(`${npmName}@${OLD.version}: integrity ${got}`);
    execFileSync('tar', ['-xzf', tgz, '-C', dir]);
    return new Map(FILES.map((f) => [f, readFileSync(join(dir, 'package', f))]));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function versions({ run, write, readBytes, assert, npmName }) {
  const dir = `/node_modules/${npmName}`;
  const now = new Map();
  for (const f of FILES) {
    const bytes = await readBytes(`${dir}/${f}`);
    assert.ok(bytes, `${dir}/${f} is installed`);
    now.set(f, bytes);
  }
  const old = published(npmName);
  const sys = async (...argv) => {
    const r = await run(argv, { cwd: '/tmp' });
    assert.equal(r.status, 0, `${argv.join(' ')}: rc ${r.status} ${r.stdout}${r.stderr}`);
    return r.stdout;
  };
  const install = async (files) => {
    for (const [f, bytes] of files) {
      const staged = `${dir}/${f}.update`;
      await write(staged, bytes);
      await sys('chmod', f === 'package.json' ? '644' : '755', staged);
      await sys('mv', '-f', staged, `${dir}/${f}`);
      assert.equal((await sys('sha256sum', `${dir}/${f}`)).split(/\s/)[0], digest('sha256', 'hex', bytes), `${f} updated in place`);
    }
  };
  const upstream = JSON.parse(Buffer.from(now.get('package.json')).toString('utf8')).homescoop.upstream;
  return { upstream, old: () => install(old), now: () => install(now) };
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

export const secrets = (colons) => {
  const keys = new Map();
  let have = false;
  for (const f of colons.split('\n').map((l) => l.split(':'))) {
    if (f[0] === 'sec' || f[0] === 'ssb') have = f[14] === '+';
    if (f[0] === 'grp') for (const grip of f[9].split(',')) keys.set(grip, have);
  }
  return keys;
};
