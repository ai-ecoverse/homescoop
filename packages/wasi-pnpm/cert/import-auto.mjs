import { createHash } from 'node:crypto';
import { tarball } from '../test/fixtures/registry.mjs';

const REGISTRY = 'http://registry.test/';
const PKGS = {};
const add = (name, files) => {
  const tgz = tarball({ 'package.json': JSON.stringify({ name, version: '1.0.0', main: 'index.js' }), ...files });
  PKGS[name] = { tgz: tgz.toString('base64'), integrity: `sha512-${createHash('sha512').update(tgz).digest('base64')}` };
};
add('tiny', { 'index.js': 'module.exports = "tiny";\n', 'lib/a.js': 'module.exports = "a";\n' });
add('other', { 'index.js': 'module.exports = "other";\n' });

const registry = {
  toString: () => `(req) => {
    const PKGS = ${JSON.stringify(PKGS)};
    const BASE = ${JSON.stringify(REGISTRY)};
    const u = new URL(req.url);
    if (u.host !== 'registry.test') return { status: 502, body: 'unreachable' };
    const path = decodeURIComponent(u.pathname.slice(1));
    const file = /^([^/]+)\\/-\\/[^/]+-1\\.0\\.0\\.tgz$/.exec(path);
    if (file && PKGS[file[1]]) return { headers: [['content-type', 'application/octet-stream']], body: Uint8Array.from(atob(PKGS[file[1]].tgz), (c) => c.charCodeAt(0)) };
    const pkg = PKGS[path];
    if (!pkg) return { status: 404, headers: [['content-type', 'application/json']], body: '{"error":"not found"}' };
    const versions = { '1.0.0': { name: path, version: '1.0.0', main: 'index.js', dist: { tarball: BASE + path + '/-/' + path + '-1.0.0.tgz', integrity: pkg.integrity } } };
    return { headers: [['content-type', 'application/json']], body: JSON.stringify({ name: path, 'dist-tags': { latest: '1.0.0' }, versions }) };
  }`,
};

export default async function (ctx) {
  const { run, write, read, assert, addUser, serve } = ctx;
  const out = (r) => `rc=${r.status}\n--- stdout\n${r.stdout.slice(-1500)}\n--- stderr\n${r.stderr.slice(-2500)}`;
  const flat = (text) => text.replace(/\s+/g, ' ');
  await serve(registry);
  await addUser({ name: 'bob' });
  const project = async (dir, extra = {}) => {
    await write(`${dir}/package.json`, JSON.stringify({ name: 'p', version: '1.0.0', private: true, dependencies: { tiny: '1.0.0', other: '1.0.0' } }));
    for (const [name, text] of Object.entries(extra)) await write(`${dir}/${name}`, text);
    await run(['chown', '-R', 'bob', dir], { cwd: '/' });
  };
  const sh = (dir, s) => run(['bash', '-c', s], { cwd: dir, user: 'bob' });
  const installed = async (dir, tag, r) => {
    assert.equal(r.status, 0, `#2570 ${tag}: the install falls back to copy: ${out(r)}`);
    assert.doesNotMatch(flat(r.stderr), /os error 63|Operation not permitted/, `#2570 ${tag}: ${out(r)}`);
    assert.equal(await read(`${dir}/node_modules/tiny/index.js`), 'module.exports = "tiny";\n', `${tag}: tiny/index.js`);
    assert.equal(await read(`${dir}/node_modules/tiny/lib/a.js`), 'module.exports = "a";\n', `${tag}: tiny/lib/a.js`);
    assert.equal(await read(`${dir}/node_modules/other/index.js`), 'module.exports = "other";\n', `${tag}: other/index.js`);
  };

  await project('/home/bob/default');
  let r = await sh('/home/bob/default', 'pnpm config get package-import-method');
  assert.equal(r.stdout.trim(), 'copy', `slicc.env's default stays copy (#2566): ${out(r)}`);

  await project('/home/bob/flag');
  r = await sh('/home/bob/flag', `pnpm install --registry ${REGISTRY} --package-import-method=auto`);
  await installed('/home/bob/flag', '--package-import-method=auto', r);

  await project('/home/bob/env');
  r = await sh('/home/bob/env', 'export PNPM_CONFIG_PACKAGE_IMPORT_METHOD=auto; pnpm config get package-import-method');
  assert.equal(r.stdout.trim(), 'auto', `the caller's PNPM_CONFIG_PACKAGE_IMPORT_METHOD wins over slicc.env: ${out(r)}`);
  r = await sh('/home/bob/env', `export PNPM_CONFIG_PACKAGE_IMPORT_METHOD=auto; pnpm install --registry ${REGISTRY}`);
  await installed('/home/bob/env', 'PNPM_CONFIG_PACKAGE_IMPORT_METHOD=auto', r);

  await project('/home/bob/hardlink');
  r = await sh('/home/bob/hardlink', `pnpm install --registry ${REGISTRY} --package-import-method=hardlink`);
  assert.notEqual(r.status, 0, `package-import-method=hardlink still refuses to copy, as upstream: ${out(r)}`);
  assert.match(flat(r.stderr), /Operation not permitted \(os error 63\)/, `hardlink names the refused link: ${out(r)}`);
  console.log('import-auto: auto by flag and by env falls back to copy; hardlink still fails with os error 63');
}
