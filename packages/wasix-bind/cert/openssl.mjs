import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const recipe = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'recipe.yaml'), 'utf8');
const FLOOR = [3, 5, 10];

export default async function openssl(ctx) {
  const { assert, read, readBytes } = ctx;
  const pinned = /\/wasix-openssl-(\d+)\.(\d+)\.(\d+)-\d+\.tgz"/.exec(recipe);
  assert.ok(pinned, 'recipe.yaml pins a wasix-openssl tarball');
  const want = pinned.slice(1, 4).join('.');
  const parts = pinned.slice(1, 4).map(Number);
  const cmp = parts.findIndex((n, i) => n !== FLOOR[i]);
  assert.ok(cmp < 0 || parts[cmp] > FLOOR[cmp], `recipe.yaml pins OpenSSL ${want}, at least ${FLOOR.join('.')} (homescoop#2461)`);
  const dir = `/node_modules/${ctx.npmName}`;
  const pkg = JSON.parse((await read(`${dir}/package.json`)) ?? '{}');
  assert.match(pkg.homescoop?.openssl ?? '', new RegExp(`^@ai-ecoverse/wasix-openssl@${want.replace(/\./g, '\\.')}-\\d+$`), `package.json homescoop.openssl is wasix-openssl ${want}: ${pkg.homescoop?.openssl}`);
  const seen = {};
  for (const name of ['dig', 'host', 'nslookup']) {
    const bytes = await readBytes(`${dir}/bin/${name}.wasm`);
    assert.ok(bytes?.length, `bin/${name}.wasm is in the tarball`);
    const texts = [...new Set(bytes.toString('latin1').match(/OpenSSL \d+\.\d+\.\d+[a-z]? \d{1,2} [A-Z][a-z]{2} \d{4}/g) ?? [])];
    seen[name] = texts;
    assert.equal(texts.length, 1, `bin/${name}.wasm holds one OPENSSL_VERSION_TEXT: ${JSON.stringify(texts)}`);
    assert.equal(texts[0].split(' ')[1], want, `bin/${name}.wasm links OpenSSL ${want} (homescoop#2461; 9.20.29-3 links 3.5.9): ${texts[0]}`);
  }
  const notices = (await read(`${dir}/THIRD-PARTY-NOTICES.md`)) ?? '';
  assert.match(notices, new RegExp(`OpenSSL ${want.replace(/\./g, '\\.')} \\(@ai-ecoverse/wasix-openssl ${want.replace(/\./g, '\\.')}-\\d+\\), Apache-2\\.0`), 'THIRD-PARTY-NOTICES.md names the OpenSSL it links');
  assert.doesNotMatch(notices, /OpenSSL 3\.5\.9\b/, 'THIRD-PARTY-NOTICES.md no longer names OpenSSL 3.5.9');
  console.log(`openssl: dig, host and nslookup link ${JSON.stringify(seen)}; package.json and THIRD-PARTY-NOTICES.md name wasix-openssl ${pkg.homescoop.openssl.split('@').pop()}`);
}
