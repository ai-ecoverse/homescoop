import { count, verdict } from '../../../scripts/musl-qsort.mjs';

export default async function (ctx) {
  const { readBytes, assert } = ctx;
  const lines = [];
  for (const program of ['strings', 'size', 'readelf']) {
    const { ok, line } = verdict(`bin/${program}.wasm`, count(Buffer.from(await readBytes(`node_modules/@ai-ecoverse/wasm-binutils/bin/${program}.wasm`))));
    assert.ok(ok, line);
    lines.push(line);
  }
  console.log(lines.join('; '));
}
