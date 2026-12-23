import { readFileSync } from 'node:fs';

const recipe = readFileSync(new URL('../recipe.yaml', import.meta.url), 'utf8');
const pinned = (name) => new RegExp(`^ {4}- "@ai-ecoverse/wasm-${name}@(\\d+\\.\\d+\\.\\d+)-\\d+"$`, 'm').exec(recipe)[1];
const ZLIB = pinned('zlib').replace(/\.0$/, '');
const LIBPNG = pinned('libpng');

export default async function inputs(ctx) {
  const { assert } = ctx;
  const dir = `/node_modules/${ctx.npmName}`;
  const notices = await ctx.read(`${dir}/THIRD-PARTY-NOTICES.md`);
  const libde265 = /^## libde265 (\S+) /m.exec(notices)[1];
  const others = [ctx.installed[0].homescoop.upstream, libde265, LIBPNG];
  for (const name of ['heif-dec', 'heif-info']) {
    const wasm = (await ctx.readBytes(`${dir}/bin/${name}.wasm`)).toString('latin1');
    const found = [...wasm.matchAll(/\0(\d+(?:\.\d+)+)(?=\0)/g)].map((m) => m[1]).filter((v) => v === ZLIB || (v.split('.').length === 3 && !others.includes(v)));
    assert.deepEqual(found, [ZLIB], `bin/${name}.wasm and its libpng have the pinned zlib`);
  }
  for (const heading of [`## zlib ${ZLIB} (@ai-ecoverse/wasm-zlib)`, `## libpng ${LIBPNG} (@ai-ecoverse/wasm-libpng)`]) assert.ok(notices.includes(`\n${heading}\n`), `THIRD-PARTY-NOTICES.md has "${heading}"`);
  assert.ok(Number(/^## Emscripten (\d+)\./m.exec(notices)[1]) >= 6, 'the programs are built with a current Emscripten and libc');
  console.log(`inputs: heif-dec and heif-info link zlib ${ZLIB} and libpng ${LIBPNG}, and are built with a current Emscripten and libc`);
}
