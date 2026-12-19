import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

const REGISTRY = 'http://registry.test/';

function header(name, size, mode) {
  const block = Buffer.alloc(512);
  block.write(name, 0, 100, 'utf8');
  block.write(`${mode.toString(8).padStart(7, '0')}\0`, 100);
  block.write('0000000\0', 108);
  block.write('0000000\0', 116);
  block.write(`${size.toString(8).padStart(11, '0')}\0`, 124);
  block.write('00000000000\0', 136);
  block.write('        ', 148);
  block.write('0', 156);
  block.write('ustar\0', 257);
  block.write('00', 263);
  let sum = 0;
  for (const byte of block) sum += byte;
  block.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
  return block;
}
function tarball(files) {
  const parts = [];
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(content);
    const mode = name.startsWith('bin/') ? 0o755 : 0o644;
    parts.push(header(`package/${name}`, data.length, mode), data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  parts.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(parts));
}

const PKGS = {};
const add = (name, version, files, extra = {}) => {
  const manifest = { name, version, main: 'index.js', ...extra };
  const tgz = tarball({ 'package.json': JSON.stringify(manifest), ...files });
  PKGS[name] ??= {};
  PKGS[name][version] = { manifest, tgz: tgz.toString('base64'), integrity: `sha512-${createHash('sha512').update(tgz).digest('base64')}` };
};
const V1 = { 'index.js': 'module.exports = "a@1";\n', 'lib/one.js': 'module.exports = 1;\n', 'bin/sa': '#!/bin/sh\necho sa-1.0.0\n' };
const V2 = { 'index.js': 'module.exports = "a@2";\n', 'lib/one.js': 'module.exports = 1;\n', 'new-only.js': 'module.exports = "new";\n', 'sub/deep/b.js': 'module.exports = "deep";\n', 'bin/sa': '#!/bin/sh\necho sa-2.0.0\n' };
add('@s/a', '1.0.0', V1, { bin: { sa: 'bin/sa' } });
add('@s/a', '2.0.0', V2, { bin: { sa: 'bin/sa' }, dependencies: { b: '1.0.0' } });
add('b', '1.0.0', { 'index.js': 'module.exports = "b";\n' });
add('other', '1.0.0', { 'index.js': 'module.exports = "other";\n' });
add('a', '1.0.0', { 'index.js': 'module.exports = "plain a@1";\n' });
add('a', '2.0.0', { 'index.js': 'module.exports = "plain a@2";\n', 'lib/two.js': 'module.exports = 2;\n' });
add('c', '1.0.0', { 'index.js': 'module.exports = "c@1.0.0";\n', 'old.js': 'module.exports = "old";\n' }, { dependencies: { a: '2.0.0' } });
add('c', '1.0.1', { 'index.js': 'module.exports = "c@1.0.1";\n' }, { dependencies: { a: '2.0.0' } });

const registry = {
  toString: () => `(req) => {
    const PKGS = ${JSON.stringify(PKGS)};
    const BASE = ${JSON.stringify(REGISTRY)};
    const u = new URL(req.url);
    if (u.host !== 'registry.test') return { status: 502, body: 'unreachable' };
    const path = decodeURIComponent(u.pathname.slice(1));
    const file = /^((?:@[^/]+\\/)?[^/]+)\\/-\\/[^/]+-(\\d+\\.\\d+\\.\\d+)\\.tgz$/.exec(path);
    if (file && PKGS[file[1]]?.[file[2]]) return { headers: [['content-type', 'application/octet-stream']], body: Uint8Array.from(atob(PKGS[file[1]][file[2]].tgz), (c) => c.charCodeAt(0)) };
    const pkg = PKGS[path];
    if (!pkg) return { status: 404, headers: [['content-type', 'application/json']], body: '{"error":"not found"}' };
    const versions = {};
    for (const [v, p] of Object.entries(pkg)) versions[v] = { ...p.manifest, dist: { tarball: BASE + path + '/-/' + path.split('/').pop() + '-' + v + '.tgz', integrity: p.integrity } };
    const latest = Object.keys(pkg).sort().pop();
    return { headers: [['content-type', 'application/json']], body: JSON.stringify({ name: path, 'dist-tags': { latest }, versions }) };
  }`,
};

const files = (set) => ['package.json', ...Object.keys(set)].sort().join(' ');

export default async function (ctx) {
  const { run, write, read, assert, addUser, serve } = ctx;
  const out = (r) => `rc=${r.status}\n--- stdout\n${r.stdout.slice(-1500)}\n--- stderr\n${r.stderr.slice(-2500)}`;
  await serve(registry);
  await addUser({ name: 'bob' });
  const app = '/home/bob/u';
  const sh = (s, cwd = app) => run(['bash', '-c', s], { cwd, user: 'bob' });
  const manifest = async (dir, deps) => {
    await write(`${dir}/package.json`, JSON.stringify({ name: 'u', version: '1.0.0', private: true, dependencies: deps }));
    await run(['chown', '-R', 'bob', dir], { cwd: '/' });
  };
  const install = async (tag, cwd = app, flags = '') => {
    const r = await sh(`pnpm install --registry ${REGISTRY} ${flags}`, cwd);
    assert.equal(r.status, 0, `${tag}: ${out(r)}`);
    return r;
  };
  const tree = async (dir) => (await sh(`shopt -s globstar dotglob nullglob; cd ${dir} && for f in **; do [ -f "$f" ] && echo "$f"; done`)).stdout.trim().split('\n').filter(Boolean).sort().join(' ');
  const exists = async (path) => (await sh(`[ -e ${path} ] && echo yes || echo no`)).stdout.trim() === 'yes';
  const stages = async (cwd = app) => (await sh('shopt -s globstar dotglob nullglob; for f in node_modules/**/*pacquet-stage*; do echo "$f"; done', cwd)).stdout.trim();
  const expectA = async (tag, version, set) => {
    assert.equal(await tree('node_modules/@s/a'), files(set), `${tag}: node_modules/@s/a holds exactly ${version}'s files`);
    assert.equal(JSON.parse((await read(`${app}/node_modules/@s/a/package.json`)) ?? '{}').version, version, `${tag}: @s/a is ${version}`);
    assert.equal(await exists('node_modules/b'), version === '2.0.0', `${tag}: b is ${version === '2.0.0' ? 'installed' : 'gone'}`);
    const bin = await sh('node_modules/.bin/sa');
    assert.equal(bin.stdout.trim(), `sa-${version}`, `${tag}: the sa bin runs ${version}'s script: ${out(bin)}`);
    assert.equal(await stages(), '', `${tag}: no *pacquet-stage* entry is left in node_modules`);
  };

  await manifest(app, { '@s/a': '1.0.0' });
  await install('#1187 a new scoped package, its @s/ parent missing');
  await expectA('install @s/a@1.0.0', '1.0.0', V1);

  await manifest(app, { '@s/a': '2.0.0' });
  await install('#1187 a scoped update that adds a dependency');
  await expectA('update @s/a to 2.0.0', '2.0.0', V2);

  await manifest(app, { '@s/a': '1.0.0' });
  await install('#1187 a scoped downgrade that drops a dependency and files');
  await expectA('downgrade @s/a to 1.0.0', '1.0.0', V1);

  let r = await sh(`pnpm add other@1.0.0 --registry ${REGISTRY}`);
  assert.equal(r.status, 0, `pnpm add other: ${out(r)}`);
  assert.equal(await read(`${app}/node_modules/other/index.js`), 'module.exports = "other";\n', 'pnpm add installs other');
  assert.ok(JSON.parse((await read(`${app}/package.json`)) ?? '{}').dependencies?.other, 'pnpm add writes other to package.json');
  r = await sh(`pnpm remove other --registry ${REGISTRY}`);
  assert.equal(r.status, 0, `pnpm remove other: ${out(r)}`);
  assert.equal(await exists('node_modules/other'), false, '#1187 pnpm remove deletes node_modules/other');
  assert.equal(JSON.parse((await read(`${app}/package.json`)) ?? '{}').dependencies?.other, undefined, 'pnpm remove drops other from package.json');
  assert.doesNotMatch((await read(`${app}/pnpm-lock.yaml`)) ?? '', /\bother@/, 'pnpm remove drops other from the lockfile');
  await expectA('after add and remove', '1.0.0', V1);

  r = await sh(`pnpm update --latest --registry ${REGISTRY}`);
  assert.equal(r.status, 0, `pnpm update --latest: ${out(r)}`);
  assert.match(JSON.parse((await read(`${app}/package.json`)) ?? '{}').dependencies?.['@s/a'] ?? '', /2\.0\.0/, 'update --latest writes @s/a 2.0.0 to package.json');
  await expectA('update --latest', '2.0.0', V2);

  r = await sh(`rm -rf node_modules && pnpm install --frozen-lockfile --registry ${REGISTRY}`);
  assert.equal(r.status, 0, `a --frozen-lockfile reinstall: ${out(r)}`);
  await expectA('--frozen-lockfile reinstall', '2.0.0', V2);

  const nested = '/home/bob/n';
  await manifest(nested, { a: '1.0.0', c: '1.0.0' });
  await install('a project whose c needs a@2 below a hoisted a@1', nested);
  const plain = async (tag, c) => {
    assert.equal(await read(`${nested}/node_modules/a/index.js`), 'module.exports = "plain a@1";\n', `${tag}: the hoisted a is 1.0.0`);
    assert.equal(await read(`${nested}/node_modules/c/index.js`), `module.exports = "c@${c}";\n`, `${tag}: c is ${c}`);
    assert.equal(await tree('/home/bob/n/node_modules/c/node_modules/a'), 'index.js lib/two.js package.json', `${tag}: c's own node_modules/a@2.0.0 is complete`);
    assert.equal(await stages(nested), '', `${tag}: no *pacquet-stage* entry is left`);
  };
  await plain('c@1.0.0 installed', '1.0.0');
  await manifest(nested, { a: '1.0.0', c: '1.0.1' });
  await install('#1187 updating c keeps its nested node_modules', nested);
  await plain('c updated to 1.0.1', '1.0.1');
  assert.equal(await exists('/home/bob/n/node_modules/c/old.js'), false, "the update removes 1.0.0's old.js");
  console.log('updates: scoped install, update, downgrade, add/remove, update --latest, frozen reinstall and a nested node_modules kept across an update');
}
