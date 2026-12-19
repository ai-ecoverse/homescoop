import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const recipe = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'recipe.yaml'), 'utf8');
const FLOOR = [3, 5, 10];

const atLeast = (a, b) => {
  for (let i = 0; i < b.length; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
};

export default async function openssl(ctx) {
  const { run, assert, pkgDir } = ctx;
  const pin = /\/wasix-openssl-((\d+)\.(\d+)\.(\d+))-(\d+)\.tgz"/.exec(recipe);
  assert.ok(pin, 'recipe.yaml sources.wasix_openssl pins a wasix-openssl tarball');
  const [, upstream] = pin;
  const revision = `${upstream}-${pin[5]}`;
  assert.ok(atLeast(pin.slice(2, 5).map(Number), FLOOR), `recipe.yaml pins wasix-openssl ${revision}, older than OpenSSL ${FLOOR.join('.')} (homescoop#2461)`);
  const v = await run(['ssh', '-V']);
  const banner = `${v.stderr || ''}${v.stdout || ''}`.trim();
  assert.equal(v.status, 0, `ssh -V: ${banner}`);
  const linked = /^OpenSSH_\S+, OpenSSL (\d+\.\d+\.\d+) /.exec(banner)?.[1];
  assert.equal(linked, upstream, `ssh -V reports OpenSSL ${linked}, recipe.yaml links wasix-openssl ${revision} (homescoop#2461): ${banner}`);
  const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
  assert.equal(pkg.homescoop?.openssl, `@ai-ecoverse/wasix-openssl@${revision}`, 'package.json homescoop.openssl');
  const notices = readFileSync(join(pkgDir, 'THIRD-PARTY-NOTICES.md'), 'utf8');
  assert.match(notices, new RegExp(`^## OpenSSL ${upstream.replace(/\./g, '\\.')} \\(@ai-ecoverse/wasix-openssl ${revision.replace(/\./g, '\\.')}\\), Apache-2\\.0$`, 'm'), 'THIRD-PARTY-NOTICES.md names the linked OpenSSL');
  const sources = readFileSync(join(pkgDir, 'SOURCES.md'), 'utf8');
  assert.match(sources, new RegExp(`^\\| @ai-ecoverse/wasix-openssl ${revision.replace(/\./g, '\\.')} \\|`, 'm'), 'SOURCES.md names the linked wasix-openssl');
  console.log(`openssl: ${banner}; package.json, THIRD-PARTY-NOTICES.md and SOURCES.md name wasix-openssl ${revision}`);
}
