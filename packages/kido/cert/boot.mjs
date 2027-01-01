// node packages/kido/cert/boot.mjs --tarball <package.tgz | npm spec>
// The package's kido_wasm_entry.wasm has the ABI of kido-wasm's own release
// (lib/abi.json, the recipe's abi.json), instantiates with only
// env.host_fetch_disk_chunk and env.host_fetch_ram_chunk, cold-boots @ai-ecoverse/kido-darwin (cert/meta.json
// peers: this run's build, else npm) to the prompt and runs commands, and a
// snapshot it saves restores into a second instance that goes on running.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { abi, differences } from '../check-abi.mjs';
import { kido } from '../../kido-darwin/cert/lib/kido.mjs';
import { arg, assetsIn, manifestOf, peer, root, unpack, wasmIn } from '../../kido-darwin/cert/lib/peers.mjs';

const pkg = unpack(arg('--tarball') ?? 'package/', 'kido');
const meta = manifestOf(pkg).slicc.kido;
const recipeVersion = JSON.parse(readFileSync(join(root, 'packages/kido/package/package.json'), 'utf8')).homescoop.upstream;
assert.equal(meta.version, recipeVersion);
assert.match(meta.commit, /^[0-9a-f]{40}$/);
const wasm = readFileSync(wasmIn(pkg));
const got = abi(wasm);
for (const want of [join(pkg, meta.abi), join(root, 'packages/kido/abi.json')]) {
  assert.deepEqual(differences(got, JSON.parse(readFileSync(want, 'utf8'))), [], `the module's ABI is ${want}`);
}
assert.deepEqual(got.imports.map((i) => `${i.module}.${i.name}`), ['env.host_fetch_disk_chunk', 'env.host_fetch_ram_chunk']);
console.log(`abi: ${got.imports.length} imports, ${got.exports.length} exports, as lib/abi.json`);
for (const missing of ['host_fetch_disk_chunk', 'host_fetch_ram_chunk']) {
  const env = { host_fetch_disk_chunk: () => -1, host_fetch_ram_chunk: () => -1 };
  delete env[missing];
  await assert.rejects(WebAssembly.instantiate(wasm, { env }), WebAssembly.LinkError, `NEGATIVE: without env.${missing} the module does not instantiate`);
}

const assets = assetsIn(peer('kido-darwin'));
const started = performance.now();
const vm = await kido({ wasm: wasmIn(pkg), assets });
await vm.ready();
console.log(`boot: the prompt after ${vm.stats().insns} instructions, ${Math.round(performance.now() - started)} ms, ${vm.stats().fetchedChunks} chunks fetched`);
const r = await vm.shell('uname -sm; echo $((6 * 7)) > /var/kido-cert');
assert.equal(r.code, 0);
assert.equal(r.output.trim(), 'Darwin arm64');
const snapshot = vm.save('lz4');
console.log(`snapshot: ${snapshot.byteLength} bytes (lz4)`);
const again = await kido({ wasm: wasmIn(pkg), assets, snapshot });
const back = await again.shell('cat /var/kido-cert; uname -r');
assert.equal(back.code, 0);
assert.deepEqual(back.output.trim().split('\n'), ['42', '25.5.0'], 'the restored guest has the write made before the snapshot');

const loop = 'i=0; while [ $i -lt 3000 ]; do i=$((i+1)); done; echo $i; for n in 1 2 3 4 5; do /bin/ls / | wc -l; done';
const interpreted = await again.shell(loop);
assert.equal(interpreted.code, 0);
assert.equal(again.compiled(), 0);
const warm = await kido({ wasm: wasmIn(pkg), assets, snapshot, compile: true });
assert.deepEqual(await warm.shell(loop), interpreted, 'compiled guest code prints what interpreted guest code prints');
assert.ok(warm.compiled() > 100, `the JIT compiled ${warm.compiled()} units after the restore`);
const cold = performance.now();
const fast = await kido({ wasm: wasmIn(pkg), assets, compile: true });
await fast.ready();
console.log(`jit: the prompt after ${Math.round(performance.now() - cold)} ms, ${fast.compiled()} units compiled`);
assert.ok(fast.compiled() > 1000, `the JIT compiled ${fast.compiled()} units in a cold boot`);
assert.deepEqual(await fast.shell(loop), interpreted);
const pipes = performance.now();
const counts = await fast.shell('for n in $(seq 200); do ls / | wc -l; done', { insns: 1e11 });
const lines = counts.output.split('\n').map((line) => line.trim());
const want = interpreted.output.split('\n').at(-1).trim();
assert.deepEqual(lines, Array(200).fill(want), 'compiled user code runs the same 200 times');
console.log(`jit: 200 pipelines in ${Math.round(performance.now() - pipes)} ms`);
console.log(`kido: PASS (${Math.round(performance.now() - started)} ms)`);
process.exit(0);
