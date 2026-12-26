// node run-wasi.mjs <ftlc.wasm> <dir> [args…]: runs ftlc.wasm on Node's WASI, in <dir>.
import { readFileSync } from 'node:fs';
import { WASI } from 'node:wasi';

const [wasm, dir, ...args] = process.argv.slice(2);
const wasi = new WASI({
  version: 'preview1',
  args: ['ftlc', ...args],
  env: { PWD: '/src', FTLC_NOCACHE: '1' },
  preopens: { '/src': dir },
  returnOnExit: true,
});
const module = await WebAssembly.compile(readFileSync(wasm));
process.exitCode = wasi.start(await WebAssembly.instantiate(module, wasi.getImportObject()));
