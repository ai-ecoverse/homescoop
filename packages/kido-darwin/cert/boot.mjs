// node packages/kido-darwin/cert/boot.mjs --tarball <package.tgz | npm spec>
// The package's share/darwin is what kido-wasm boots: its layout checks
// against the recipe's image pins, then a cold boot with @ai-ecoverse/wasm-kido
// (cert/meta.json peers: this run's build, else npm) to the prompt, the
// guest's commands, its disk, and its network before and after guest.setup.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, inflateRawSync } from 'node:zlib';
import { kido } from './lib/kido.mjs';
import { arg, assetsIn, manifestOf, peer, root, unpack, wasmIn } from './lib/peers.mjs';

const pkg = unpack(arg('--tarball') ?? 'package/', 'kido-darwin');
const assets = assetsIn(pkg);
const recipe = JSON.parse(execFileSync(process.execPath, [join(root, 'scripts/read-recipe.mjs'), 'kido-darwin', '--json'], { encoding: 'utf8' }));
const manifest = JSON.parse(readFileSync(join(assets, 'manifest.json'), 'utf8'));
const disk = JSON.parse(readFileSync(join(assets, 'disk.manifest.json'), 'utf8'));

assert.equal(manifestOf(pkg).slicc.kido.manifest, `${manifestOf(pkg).slicc.kido.assets}/manifest.json`);
assert.equal(manifest.version, 1);
assert.equal(manifest.snapshot, undefined, 'no snapshot: slicc-darwin takes its own');
assert.equal(manifest.image.manifest, `sha256:${recipe.source.sha256}`);
assert.equal(manifest.image.index, recipe.image.index);
assert.deepEqual(manifest.image.layers, {
  'disk.img': `sha256:${recipe.sources.disk.sha256}`,
  kernel: `sha256:${recipe.sources.kernel.sha256}`,
  'initrd.cpio': `sha256:${recipe.sources.initrd.sha256}`,
});
assert.equal(manifest.image.revision, recipe.sources.licensing.commit);
assert.equal(manifest.coldBoot.bootArgs, recipe.guest.bootArgs);
assert.deepEqual(manifest.guest.setup, recipe.guest.setup);
assert.equal(readFileSync(join(assets, manifest.coldBoot.kernelPath)).byteLength, manifest.coldBoot.kernelBytes);
const initrd = readFileSync(join(assets, manifest.coldBoot.initrdPath));
assert.equal(initrd.byteLength, manifest.coldBoot.initrdBytes);
assert.equal(gunzipSync(initrd).byteLength, manifest.coldBoot.initrdUncompressedBytes);
assert.equal(gunzipSync(initrd).toString('latin1', 0, 6), '070701', 'initrd.cpio.gz holds a newc cpio');
for (const k of ['totalBytes', 'chunkSize', 'totalChunks', 'presentCount', 'packedBytes', 'compression']) assert.equal(manifest.disk[k], disk[k], `disk.${k}`);
assert.equal(disk.totalBytes, 8 * 1024 ** 3);
assert.equal(disk.totalChunks * disk.chunkSize, disk.totalBytes);
assert.equal(disk.presentChunks.length, disk.presentCount);
const files = readdirSync(join(assets, 'chunks')).sort();
assert.deepEqual(files, disk.presentChunks.map((i) => `${i}.bin`).sort(), 'chunks/ holds exactly the present chunks');
let packed = 0;
for (const i of disk.presentChunks) {
  const bytes = readFileSync(join(assets, disk.chunkPathTemplate.replace('{idx}', String(i))));
  packed += bytes.byteLength;
  const raw = inflateRawSync(bytes);
  assert.equal(raw.byteLength, disk.chunkSize, `chunk ${i} inflates to one chunk`);
  assert.ok(raw.some((b) => b !== 0), `chunk ${i} is not all zero`);
}
assert.equal(packed, disk.packedBytes);
assert.ok(existsSync(join(pkg, 'NOTICE')) && readFileSync(join(pkg, 'LICENSE'), 'utf8').startsWith('# Licensing'));
assert.ok(readdirSync(join(pkg, 'share/licenses')).includes('APSL-2.0.txt'));
console.log(`layout: ${disk.presentCount} of ${disk.totalChunks} chunks (${disk.packedBytes} bytes), kernel ${manifest.coldBoot.kernelBytes}, initrd ${manifest.coldBoot.initrdBytes}, image ${manifest.image.manifest}`);

const connects = [];
const started = performance.now();
const vm = await kido({
  wasm: wasmIn(peer('kido')),
  assets,
  connect(host, port, stream) {
    connects.push(`${host}:${port}`);
    if (port !== 7) return false;
    stream.write(new TextEncoder().encode(`served to ${host}\n`));
    stream.end();
    return true;
  },
});
await vm.ready();
console.log(`boot: the prompt after ${vm.stats().insns} instructions, ${Math.round(performance.now() - started)} ms`);
const run = async (command) => {
  const r = await vm.shell(command);
  console.log(`$ ${command} (${r.code})\n${r.output.trimEnd()}`);
  return r;
};
assert.match((await run('uname -a')).output, /^Darwin .* 25\.5\.0 .*RELEASE_ARM64_VIRT arm64/);
const vers = (await run('sw_vers')).output;
assert.match(vers, /ProductName:\s+KidoDarwin/);
assert.match(vers, /ProductVersion:\s+26\.5/);
assert.equal((await run('echo kido > /var/cert && cat /var/cert')).output.trim(), 'kido');
const before = await run('netcat cert.kido-darwin.invalid 7 </dev/null');
assert.notEqual(before.code, 0, 'NEGATIVE: before guest.setup the guest has no network');
assert.deepEqual(connects, []);
await vm.setup();
const byIp = await run('netcat 192.0.2.7 7 </dev/null');
assert.equal(byIp.output.trim(), 'served to 192.0.2.7');
const byName = await run('netcat cert.kido-darwin.invalid 7 </dev/null');
assert.equal(byName.code, 0);
assert.equal(byName.output.trim(), 'served to cert.kido-darwin.invalid');
assert.deepEqual(connects, ['192.0.2.7:7', 'cert.kido-darwin.invalid:7']);
console.log(`kido-darwin: PASS (${Math.round(performance.now() - started)} ms)`);
process.exit(0);
