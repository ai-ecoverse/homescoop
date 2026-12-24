import { count, verdict } from '../../../scripts/musl-qsort.mjs';

export default async function (ctx) {
  const { readBytes, assert } = ctx;
  const { ok, line } = verdict('bin/find.wasm', count(Buffer.from(await readBytes('node_modules/@ai-ecoverse/wasm-findutils/bin/find.wasm'))));
  assert.ok(ok, line);
  console.log(line);
}
