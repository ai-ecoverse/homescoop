import { readFileSync } from 'node:fs';
import { constants, deflateSync, inflateSync } from 'node:zlib';

const PINNED = /^ {4}- "@ai-ecoverse\/wasm-zlib@(\d+\.\d+\.\d+)-\d+"$/m.exec(readFileSync(new URL('../recipe.yaml', import.meta.url), 'utf8'))[1].replace(/\.0$/, '');
const CWD = '/home/qpzlib';

const noise = (length) => {
  let x = 1;
  return Buffer.from(Array.from({ length }, () => (x = (x * 48271) % 2147483647) & 255));
};
const DATA = {
  empty: Buffer.alloc(0),
  text: Buffer.from(Array.from({ length: 40000 }, (_, i) => `${i} 0 obj << /Type /Page /Parent 2 0 R >> endobj\n`).join('')),
  noise: noise(200000),
};
const STREAMS = {
  stored: { level: 0 },
  fixed: { strategy: constants.Z_FIXED },
  'level 1': { level: 1 },
  'level 9': { level: 9 },
  'a 512-byte window': { windowBits: 9 },
};

export default async function zlib(ctx) {
  const { run, write, assert } = ctx;
  const qpdf = ctx.installed[0].homescoop.upstream;
  for (const name of ['qpdf', 'zlib-flate']) {
    const wasm = (await ctx.readBytes(`/node_modules/${ctx.npmName}/bin/${name}.wasm`)).toString('latin1');
    const found = [...wasm.matchAll(/\0(\d+(?:\.\d+)+)(?=\0)/g)].map((m) => m[1]).filter((v) => v === PINNED || (v !== qpdf && v.split('.').length === 3));
    assert.deepEqual(found, [PINNED], `bin/${name}.wasm links the pinned zlib`);
  }
  const notices = await ctx.read(`/node_modules/${ctx.npmName}/THIRD-PARTY-NOTICES.md`);
  assert.ok(notices.includes(`\n## zlib ${PINNED} (@ai-ecoverse/wasm-zlib)\n`), `THIRD-PARTY-NOTICES.md names zlib ${PINNED}`);

  const flate = async (args, input) => {
    await write(`${CWD}/in`, input);
    const r = await run(['bash', '-c', 'zlib-flate "$@" < in > out', 'zlib-flate', ...args], { cwd: CWD });
    assert.equal(r.status, 0, `zlib-flate ${args.join(' ')}: rc=${r.status} ${r.stderr}`);
    return ctx.readBytes(`${CWD}/out`);
  };
  const same = (got, want, what) => assert.ok(Buffer.from(got).equals(want), `${what}: ${got.length} bytes, want ${want.length}`);
  for (const [what, data] of Object.entries(DATA)) {
    for (const [how, options] of Object.entries(STREAMS)) same(await flate(['-uncompress'], deflateSync(data, options)), data, `zlib-flate -uncompress, ${what}, ${how}`);
    for (const level of data.length ? [1, 6, 9] : []) same(inflateSync(await flate([`-compress=${level}`], data)), data, `zlib-flate -compress=${level}, ${what}, read by Node's zlib`);
  }
  console.log(`zlib: qpdf and zlib-flate link zlib ${PINNED}; zlib-flate and Node's zlib read each other's streams`);
}
