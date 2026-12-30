import { count, verdict } from '../../../scripts/musl-qsort.mjs';

const PKG = '/node_modules/@ai-ecoverse/wasm-boxedwine';

export default async function ({ readBytes, assert }) {
  const { ok, line } = verdict('engine/boxedwine.wasm', count(Buffer.from(await readBytes(`${PKG}/engine/boxedwine.wasm`))));
  assert.ok(ok, line);
  console.log(line);
}
