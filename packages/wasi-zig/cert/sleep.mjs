import { verdict, waits } from '../../../scripts/wasm-waits.mjs';

const WASM = 'node_modules/@ai-ecoverse/wasi-zig/bin/zig.wasm';

export default async function ({ readBytes, assert }) {
  const { ok, line } = verdict('bin/zig.wasm', waits(await readBytes(WASM)));
  assert.ok(ok, line);
  console.log(`sleep: ${line}`);
}
