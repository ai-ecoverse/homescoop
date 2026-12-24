import { constants, deflateRawSync, deflateSync, gzipSync } from 'node:zlib';
import { runRows } from './lib/rows.mjs';
import { recipeVersions } from './lib/version.mjs';

const ZLIB = recipeVersions().zlib.replace(/\.0$/, '');

async function responder(req) {
  const [, encoding, body] = new URL(req.url).pathname.split('/');
  const bytes = Uint8Array.from(atob(body.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
  return { headers: [['content-type', 'application/octet-stream'], ['content-encoding', encoding]], body: bytes };
}

const noise = (length) => {
  let x = 1;
  return Buffer.from(Array.from({ length }, () => (x = (x * 48271) % 2147483647) & 127));
};
const DATA = { text: Buffer.from(Array.from({ length: 4000 }, (_, i) => `line ${i % 50}\n`).join('')), noise: noise(3000) };
const FORMATS = {
  gzip: ['gzip', gzipSync],
  'deflate with a zlib header': ['deflate', deflateSync],
  'raw deflate': ['deflate', deflateRawSync],
};
const STREAMS = { 'fixed codes': { strategy: constants.Z_FIXED }, 'level 1': { level: 1 }, 'level 9': { level: 9 }, 'a small window': { windowBits: 9 } };

export default async function zlib(ctx) {
  const { run, serve, assert } = ctx;
  await serve(responder);
  const rows = [
    ['curl and its notices have the zlib that recipe.yaml pins', async () => {
      const version = (await run(['curl', '--version'])).stdout.split('\n')[0];
      assert.ok(version.endsWith(` zlib/${ZLIB}`), version);
      const notices = await ctx.read(`/node_modules/${ctx.npmName}/THIRD-PARTY-NOTICES.md`);
      assert.ok(notices.includes(`\n## zlib ${ZLIB} (@ai-ecoverse/wasm-zlib)\n`), `THIRD-PARTY-NOTICES.md names no zlib ${ZLIB}`);
    }],
  ];
  for (const [format, [encoding, compress]] of Object.entries(FORMATS)) {
    rows.push([`--compressed reads ${format}`, async () => {
      for (const [what, data] of Object.entries(DATA)) {
        for (const [how, options] of Object.entries(STREAMS)) {
          const r = await run(['curl', '-sS', '--compressed', `http://cert.test/${encoding}/${compress(data, options).toString('base64url')}`]);
          assert.equal(r.status, 0, `${what}, ${how}: rc=${r.status} ${r.stderr}`);
          assert.ok(r.stdout === data.toString(), `${what}, ${how}: ${r.stdout.length} of ${data.length} bytes`);
        }
      }
    }]);
  }
  await runRows(assert, 'zlib', rows);
}
