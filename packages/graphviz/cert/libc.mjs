import { count, verdict } from '../../../scripts/musl-qsort.mjs';

export default async function (ctx) {
  const { readBytes, assert } = ctx;
  const { ok, line } = verdict('bin/dot.wasm', count(Buffer.from(await readBytes('node_modules/@ai-ecoverse/wasm-graphviz/bin/dot.wasm'))));
  assert.ok(ok, line);
  console.log(line);
}
