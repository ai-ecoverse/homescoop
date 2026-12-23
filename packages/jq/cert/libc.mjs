import { count, verdict } from '../../../scripts/musl-qsort.mjs';

const WASM = '/node_modules/@ai-ecoverse/wasm-jq/bin/jq.wasm';

export default async function (ctx) {
  const { readBytes, assert } = ctx;
  const bytes = await readBytes(WASM.slice(1));
  assert.ok(bytes?.length, `${WASM} is installed`);
  const { ok, line } = verdict('bin/jq.wasm', count(Buffer.from(bytes)));
  assert.ok(ok, line);
  console.log(line);
}
