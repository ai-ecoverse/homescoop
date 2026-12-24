import { createHash } from 'node:crypto';
import { tarball } from '../test/fixtures/registry.mjs';

const REGISTRY = 'http://registry.test/';
const PKGS = {};
const add = (name, version, n) => {
  const files = { 'package.json': JSON.stringify({ name, version, main: 'lib/f000.js' }) };
  for (let i = 0; i < n; i++) files[`lib/f${String(i).padStart(3, '0')}.js`] = `module.exports = ${JSON.stringify(`${name}@${version} ${i}`)};\n`;
  const tgz = tarball(files);
  PKGS[name] ??= {};
  PKGS[name][version] = { tgz: tgz.toString('base64'), integrity: `sha512-${createHash('sha512').update(tgz).digest('base64')}` };
};
add('big', '1.0.0', 40);
add('big', '2.0.0', 50);

const registry = {
  toString: () => `(req) => {
    const PKGS = ${JSON.stringify(PKGS)};
    const BASE = ${JSON.stringify(REGISTRY)};
    const u = new URL(req.url);
    if (u.host !== 'registry.test') return { status: 502, body: 'unreachable' };
    const path = decodeURIComponent(u.pathname.slice(1));
    const file = /^([^/]+)\\/-\\/[^/]+-(\\d+\\.\\d+\\.\\d+)\\.tgz$/.exec(path);
    if (file && PKGS[file[1]]?.[file[2]]) return { headers: [['content-type', 'application/octet-stream']], body: Uint8Array.from(atob(PKGS[file[1]][file[2]].tgz), (c) => c.charCodeAt(0)) };
    const pkg = PKGS[path];
    if (!pkg) return { status: 404, headers: [['content-type', 'application/json']], body: '{"error":"not found"}' };
    const versions = {};
    for (const [v, p] of Object.entries(pkg)) versions[v] = { name: path, version: v, main: 'lib/f000.js', dist: { tarball: BASE + path + '/-/' + path + '-' + v + '.tgz', integrity: p.integrity } };
    const latest = Object.keys(pkg).sort().pop();
    return { headers: [['content-type', 'application/json']], body: JSON.stringify({ name: path, 'dist-tags': { latest }, versions }) };
  }`,
};

export default async function (ctx) {
  const { run, write, assert, addUser, serve } = ctx;
  const out = (r) => `rc=${r.status}\n--- stdout\n${r.stdout.slice(-1500)}\n--- stderr\n${r.stderr.slice(-2500)}`;
  await serve(registry);
  await addUser({ name: 'bob' });
  const sh = (cwd, s) => run(['bash', '-c', s], { cwd, user: 'bob' });
  const manifest = async (file, deps, extra = {}) => {
    await write(file, JSON.stringify({ name: 'sweep', version: '1.0.0', private: true, ...extra, dependencies: deps }));
    await run(['chown', '-R', 'bob', file.slice(0, file.lastIndexOf('/'))], { cwd: '/' });
  };
  const state = async (cwd, md) => (await sh(cwd, `shopt -s nullglob; d=${md}/big; f=("$d"/lib/*); v=; [ -f $d/package.json ] && { read -r v < $d/package.json; v=\${v#*version?:?}; v=\${v%%[!0-9.]*}; }; echo "\${#f[@]} \${v:-nopj}"`)).stdout.trim();
  const stages = async (cwd, md) => (await sh(cwd, `shopt -s nullglob dotglob; for f in ${md}/big_pacquet-stage_* ${md}/.pacquet-stage-leftover[s]; do echo "\${f#${md}/}"; done`)).stdout.trim().split('\n').filter(Boolean);
  const install = async (cwd, tag, cmd = 'install') => {
    const r = await sh(cwd, `pnpm ${cmd} --registry ${REGISTRY}`);
    assert.equal(r.status, 0, `${tag}: ${out(r)}`);
    return r;
  };
  const leaveOne = async (cwd, md, tag, update) => {
    let r = await sh(cwd, `mkdir ${md}/big/lockd && echo x > ${md}/big/lockd/x && chmod 500 ${md}/big/lockd`);
    assert.equal(r.status, 0, out(r));
    r = await update();
    assert.equal(await state(cwd, md), '50 2.0.0', `${tag}: big is 2.0.0 after the update over a read-only entry: ${out(r)}`);
    const left = await stages(cwd, md);
    assert.equal(left.length, 2, `${tag}: one big_pacquet-stage_* and its record are left: ${left.join(' ')}`);
    assert.match(r.stdout + r.stderr, new RegExp(`${md}/${left.find((n) => n.startsWith('big_'))}`), `#1532 ${tag}: the update names the leftover: ${out(r)}`);
    return left;
  };

  const s1 = '/home/bob/s1';
  await manifest(`${s1}/package.json`, { big: '1.0.0' });
  await install(s1, 'install big@1.0.0');
  await manifest(`${s1}/package.json`, { big: '2.0.0' });
  await leaveOne(s1, 'node_modules', 'a downgrade', () => install(s1, 'update to big@2.0.0'));
  let r = await sh(s1, 'mkdir -p node_modules/old_pacquet-stage_1_2_3 && echo keep > node_modules/old_pacquet-stage_1_2_3/keep && chmod -R u+w node_modules');
  assert.equal(r.status, 0, out(r));
  await manifest(`${s1}/package.json`, { big: '1.0.0' });
  r = await install(s1, 'the downgrade to big@1.0.0 after chmod -R u+w');
  assert.doesNotMatch(r.stdout, /Already up to date/, `the downgrade changes the tree: ${out(r)}`);
  assert.equal(await state(s1, 'node_modules'), '40 1.0.0', 'big is 1.0.0 again');
  assert.deepEqual(await stages(s1, 'node_modules'), [], `#1187 an install that changes the tree sweeps the recorded leftover and its record: ${out(r)}`);
  r = await sh(s1, 'cat node_modules/old_pacquet-stage_1_2_3/keep');
  assert.equal(r.stdout, 'keep\n', '#1187 and leaves an unrecorded stage-named directory alone');

  const s2 = '/home/bob/s2';
  await manifest(`${s2}/package.json`, { big: '1.0.0' });
  await install(s2, 'install big@1.0.0');
  await manifest(`${s2}/package.json`, { big: '2.0.0' });
  await leaveOne(s2, 'node_modules', 'install --force', () => install(s2, 'update to big@2.0.0'));
  r = await sh(s2, `chmod -R u+w node_modules && pnpm install --force --registry ${REGISTRY}`);
  assert.equal(r.status, 0, `pnpm install --force: ${out(r)}`);
  assert.equal(await state(s2, 'node_modules'), '50 2.0.0', 'big is 2.0.0 after --force');
  assert.deepEqual(await stages(s2, 'node_modules'), [], `#1187 pnpm install --force sweeps the leftover and its record: ${out(r)}`);

  const ws = '/home/bob/ws';
  await write(`${ws}/pnpm-workspace.yaml`, "packages:\n  - 'pkgs/*'\n");
  await manifest(`${ws}/package.json`, {}, { name: 'ws-root' });
  await manifest(`${ws}/pkgs/p1/package.json`, { big: '1.0.0' }, { name: 'p1' });
  await install(ws, 'a workspace member needs big@1.0.0');
  const md = (await sh(ws, 'for d in node_modules pkgs/p1/node_modules; do [ -f $d/big/package.json ] && { echo $d; break; }; done')).stdout.trim();
  assert.ok(md, 'big is installed in the workspace');
  console.log(`sweep: the workspace's big is in ${md}`);
  await manifest(`${ws}/pkgs/p1/package.json`, { big: '2.0.0' }, { name: 'p1' });
  await leaveOne(ws, md, 'a hoisted workspace', () => install(ws, 'the member updates to big@2.0.0'));
  r = await sh(ws, `chmod -R u+w . && pnpm install --registry ${REGISTRY}`);
  assert.equal(r.status, 0, `the workspace install after chmod -R u+w: ${out(r)}`);
  assert.deepEqual(await stages(ws, md), [], `#1187 a workspace install sweeps the member's leftover (12.9.1-20 never did): ${out(r)}`);

  const s4 = '/home/bob/s4';
  await manifest(`${s4}/package.json`, { big: '1.0.0' });
  await install(s4, 'install big@1.0.0');
  await leaveOne(s4, 'node_modules', 'pnpm add', () => sh(s4, `pnpm add big@2.0.0 --registry ${REGISTRY}`));
  r = await sh(s4, `chmod -R u+w node_modules && pnpm install --registry ${REGISTRY}`);
  assert.equal(r.status, 0, `the install after pnpm add and chmod -R u+w: ${out(r)}`);
  assert.deepEqual(await stages(s4, 'node_modules'), [], `#1187 the leftover of pnpm add is swept: ${out(r)}`);

  const s5 = '/home/bob/s5';
  await manifest(`${s5}/package.json`, { big: '1.0.0' });
  await install(s5, 'install big@1.0.0');
  r = await sh(s5, [
    'mkdir -p /home/bob/precious /home/bob/precious2/x_pacquet-stage_1_2_3',
    'echo keep > /home/bob/precious/keep.txt',
    'echo keep > /home/bob/precious2/x_pacquet-stage_1_2_3/keep.txt',
    'ln -s /home/bob/precious node_modules/evil_pacquet-stage_1_2_3',
    'ln -s /home/bob/precious2 node_modules/link',
    "printf 'evil_pacquet-stage_1_2_3\\nlink/x_pacquet-stage_1_2_3\\n' > node_modules/.pacquet-stage-leftovers",
  ].join(' && '));
  assert.equal(r.status, 0, out(r));
  await install(s5, 'an install over a record that names symlinks');
  r = await sh(s5, 'cat /home/bob/precious/keep.txt /home/bob/precious2/x_pacquet-stage_1_2_3/keep.txt');
  assert.equal(r.stdout, 'keep\nkeep\n', `#1187 a recorded symlink, and a record through a symlinked directory, never delete what they point at: ${out(r)}`);
  assert.equal(await state(s5, 'node_modules'), '40 1.0.0', 'big is untouched');
  console.log('sweep: a downgrade, --force, a hoisted workspace and pnpm add sweep recorded leftovers; unrecorded and symlinked targets survive');
}
