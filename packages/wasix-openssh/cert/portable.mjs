import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const recipe = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'recipe.yaml'), 'utf8');

export default async function portable(ctx) {
  const { assert, pkgDir, published, run } = ctx;
  const pin = /\/openssh-(10\.7p1)\.tar\.gz"/.exec(recipe)?.[1];
  assert.ok(pin, 'recipe.yaml source.url pins OpenSSH 10.7p1');
  const banner = async (ssh) => {
    const r = await run([ssh, '-V']);
    return /^OpenSSH_(\S+), /.exec(`${r.stderr}${r.stdout}`)?.[1];
  };
  assert.equal(await banner('ssh'), '10.7p2', 'ssh -V names the release as upstream does in the tarball it calls 10.7p1 and 10.7p2');
  assert.equal(await banner(await published('ssh')), '10.6p2');
  const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
  assert.equal(pkg.homescoop.upstream, pin);

  const algorithms = async (ssh) => {
    const r = await run([ssh, '-F', '/dev/null', '-G', 'example.invalid']);
    assert.equal(r.status, 0, r.stderr);
    return /^casignaturealgorithms (\S+)$/m.exec(r.stdout)?.[1].split(',');
  };
  const before = await algorithms(await published('ssh'));
  const now = await algorithms('ssh');
  const added = ['sk-ecdsa-sha2-nistp384@openssh.com', 'webauthn-sk-ecdsa-sha2-nistp384@openssh.com', 'ssh-mldsa87-p384'];
  assert.ok(before.includes('ssh-mldsa44-ed25519') && !before.some((a) => added.includes(a)), before.join());
  assert.deepEqual(now.filter((a) => !added.includes(a)), before, 'the default CA signature algorithms keep the published ones');
  assert.deepEqual(now.filter((a) => !before.includes(a)), added, 'the default CA signature algorithms that 10.7 adds');

  const zlib = /\/wasix-zlib-(\S+)\.tgz"/.exec(recipe)?.[1];
  assert.equal(pkg.homescoop.zlib, `@ai-ecoverse/wasix-zlib@${zlib}`);
  const notices = readFileSync(join(pkgDir, 'THIRD-PARTY-NOTICES.md'), 'utf8');
  assert.ok(notices.includes(`## zlib 1.4 (@ai-ecoverse/wasix-zlib ${zlib})`), 'THIRD-PARTY-NOTICES.md names zlib 1.4 and the pinned wasix-zlib');
  console.log(`portable: source.url has ${pin} and ssh -V says 10.7p2; ssh-mldsa87-p384 joins the default CA signature algorithms; package.json and the notices name wasix-zlib ${zlib}`);
}
