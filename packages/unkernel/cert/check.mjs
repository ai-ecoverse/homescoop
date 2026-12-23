// wasm-unkernel's cert (host-node): the tarball is upstream's npm tarball
// unkernel@<version> byte for byte (dist/ and the licences), plus the
// release's distros.json; slicc.unkernel is that index's abi and base; and
// the package's own SDK boots slicc-alpine's image (at its recipe's pin),
// whose guest names that base bundle.
//
//   node packages/unkernel/cert/check.mjs --tarball <package.tgz | npm spec>
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { boot, fetchPinned, json, pin, sdk, sha256, tarballArg, unpack } from './lib/unkernel.mjs';

const pkg = unpack(tarballArg(), 'wasm-unkernel-cert');
const manifest = json(join(pkg, 'package.json'));
console.log(`== ${manifest.name}@${manifest.version}`);
const upstream = unpack(await fetchPinned(pin('unkernel')), 'unkernel-upstream');
const up = json(join(upstream, 'package.json'));
assert.equal(manifest.homescoop.upstream, up.version, 'homescoop.upstream is the npm version repackaged');

const walk = (dir, out = []) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
};
const files = (dir) => walk(dir).map((p) => relative(dir, p)).filter((p) => p !== 'package.json' && p !== 'README.md').sort();
const ours = files(pkg);
assert.deepEqual(ours.filter((f) => f !== 'distros.json'), files(upstream).filter((f) => f !== 'README.md'), "the package's files are upstream's (README.md and package.json aside) plus distros.json");
for (const f of ours.filter((x) => x !== 'distros.json')) {
  assert.equal(sha256(readFileSync(join(pkg, f))), sha256(readFileSync(join(upstream, f))), `${f} is upstream's bytes`);
  assert.equal(statSync(join(pkg, f)).mode & 0o777, statSync(join(upstream, f)).mode & 0o777, `${f} keeps upstream's mode`);
}
console.log(`== ${ours.length - 1} files byte for byte upstream's unkernel@${up.version}`);

const { './distros.json': added, ...exports } = manifest.exports;
assert.equal(added, './distros.json');
assert.deepEqual(exports, up.exports, "upstream's exports");
assert.equal(manifest.license, up.license, "upstream's licence");
assert.equal(manifest.engines.node, up.engines.node, "upstream's Node floor");
assert.equal(manifest.bin, undefined, 'no bin: the CLI is for Node');

const distrosBytes = readFileSync(join(pkg, 'distros.json'));
assert.equal(sha256(distrosBytes), pin('unkernel', 'distros').sha256, "distros.json is the release's, at the recipe's pin");
const distros = JSON.parse(distrosBytes);
assert.deepEqual(manifest.slicc.unkernel, { abi: distros.abi, base: distros.base, release: `v${up.version}` }, "slicc.unkernel is distros.json's abi and base");
assert.ok(readFileSync(join(pkg, 'dist/unkernel.wasm')).includes(Buffer.from(distros.base)), `unkernel.wasm carries the base bundle ${distros.base}`);
console.log(`== slicc.unkernel ${JSON.stringify(manifest.slicc.unkernel)}`);

const api = await sdk(pkg);
const alpine = await fetchPinned(pin('slicc-alpine'));
const { run, stop } = await boot(api, { distro: alpine });
let r = await run('cat /usr/lib/kw-base; uname -sm; cat /etc/alpine-release', 'user');
assert.equal(r.stdout, `${distros.base}\nLinux aarch64\n3.24.4\n`, "the package's SDK boots the Alpine image of distros.json, whose guest names the same base bundle");
r = await run('echo "$((6 * 7))" | sha256sum; exit 3', 'user');
assert.equal(r.exitCode, 3, 'exit status of a guest program');
assert.equal(r.stdout, `${sha256('42\n')}  -\n`, 'its stdout');
await stop();
console.log('wasm-unkernel cert: PASS');
process.exit(0);
