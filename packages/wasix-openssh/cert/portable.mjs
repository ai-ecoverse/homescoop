import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const recipe = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'recipe.yaml'), 'utf8');

export default async function portable(ctx) {
  const { assert, pkgDir, published, run } = ctx;
  const pin = /\/openssh-(10\.6p\d+)\.tar\.gz"/.exec(recipe)?.[1];
  assert.ok(pin, 'recipe.yaml source.url pins a portable OpenSSH 10.6 tarball');
  const banner = async (ssh) => {
    const r = await run([ssh, '-V']);
    return /^OpenSSH_(\S+), /.exec(`${r.stderr}${r.stdout}`)?.[1];
  };
  assert.equal(await banner('ssh'), pin, 'ssh -V names the portable release in recipe.yaml');
  assert.equal(await banner(await published('ssh')), '10.6p1');
  const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
  assert.equal(pkg.homescoop.upstream, pin);

  const algorithms = async (ssh) => {
    const r = await run([ssh, '-F', '/dev/null', '-G', 'example.invalid']);
    assert.equal(r.status, 0, r.stderr);
    return /^casignaturealgorithms (\S+)$/m.exec(r.stdout)?.[1].split(',');
  };
  const before = await algorithms(await published('ssh'));
  assert.ok(before.includes('ssh-ed25519') && !before.includes('ssh-mldsa44-ed25519'), before.join());
  assert.deepEqual(await algorithms('ssh'), [...before, 'ssh-mldsa44-ed25519'], 'the default CA signature algorithms are the published ones and ssh-mldsa44-ed25519');

  const zlib = /\/wasix-zlib-(\S+)\.tgz"/.exec(recipe)?.[1];
  assert.equal(pkg.homescoop.zlib, `@ai-ecoverse/wasix-zlib@${zlib}`);
  const notices = readFileSync(join(pkgDir, 'THIRD-PARTY-NOTICES.md'), 'utf8');
  assert.ok(notices.includes(`(@ai-ecoverse/wasix-zlib ${zlib})`), 'THIRD-PARTY-NOTICES.md names the linked wasix-zlib');
  const wasm = readFileSync(join(pkgDir, 'bin/ssh.wasm')).toString('latin1');
  assert.match(wasm, / deflate 1\.4 Copyright/, 'ssh.wasm links zlib 1.4');
  assert.doesNotMatch(wasm, / (?:in|de)flate 1\.3/, 'ssh.wasm still links zlib 1.3');
  console.log(`portable: ssh -V says ${pin}; ssh-mldsa44-ed25519 joins the default CA signature algorithms; zlib is ${zlib}`);
}
