import { LOCKFILE, OWN_PEER_BLOCK, PROJECT, PROJECT_WITH_OWN_PEER, packages } from './lib/lockfile-project.mjs';
import { REGISTRY, leaveNothing, report, responder } from './lib/registry.mjs';

const RESOLVE = `pnpm install --lockfile-only --ignore-scripts --ignore-pnpmfile --registry ${REGISTRY}`;

export default async function (ctx) {
  const { run, write, read, assert, addUser, serve } = ctx;
  await serve(responder(packages));
  await addUser({ name: 'bob' });
  const project = async (dir, files) => {
    for (const [file, text] of Object.entries({ ...files, '.pnpmfile.cjs': 'throw new Error("the pnpmfile was loaded");\n' })) await write(`${dir}/${file}`, text);
    await run(['chown', '-R', 'bob', dir], { cwd: '/' });
  };
  const sh = (dir, line) => run(['bash', '-c', line], { cwd: dir, user: 'bob' });

  const locked = '/home/bob/locked';
  await project(locked, PROJECT);
  let r = await sh(locked, RESOLVE);
  assert.equal(r.status, 0, `${RESOLVE}: ${report(r)}`);
  assert.equal(await read(`${locked}/pnpm-lock.yaml`), LOCKFILE, 'pnpm-lock.yaml is byte for byte the one native pnpm has written since 12.9.1');
  r = await sh(locked, 'ls -d node_modules');
  assert.notEqual(r.status, 0, '--lockfile-only writes no node_modules');

  r = await sh(locked, `${RESOLVE} --frozen-lockfile`);
  assert.equal(r.status, 0, `--frozen-lockfile on the lockfile it wrote: ${report(r)}`);
  assert.equal(await read(`${locked}/pnpm-lock.yaml`), LOCKFILE, '--frozen-lockfile leaves pnpm-lock.yaml alone');

  await project(locked, { 'package.json': PROJECT['package.json'].replace('"dep": "1.2.0"', '"dep": "1.1.0"') });
  r = await sh(locked, `${RESOLVE} --frozen-lockfile`);
  assert.equal(r.status, 1, `--frozen-lockfile refuses a changed package.json: ${report(r)}`);
  assert.match(r.stderr, /ERR_PNPM_OUTDATED_LOCKFILE/, report(r));
  assert.equal(await read(`${locked}/pnpm-lock.yaml`), LOCKFILE, 'a refused install leaves pnpm-lock.yaml alone');

  const own = '/home/bob/own-peer';
  await project(own, PROJECT_WITH_OWN_PEER);
  r = await sh(own, RESOLVE);
  assert.equal(r.status, 0, `${RESOLVE} with a package that brings its own peer: ${report(r)}`);
  const lock = await read(`${own}/pnpm-lock.yaml`);
  assert.ok(lock.includes(`\n${OWN_PEER_BLOCK}\n`), `a dependency that is also a peer is recorded as a peer: ${lock.slice(lock.indexOf('packages:'), lock.indexOf('snapshots:'))}`);

  const none = '/home/bob/no-lockfile';
  await project(none, { 'package.json': '{"name":"none","version":"1.0.0","dependencies":{"dep":"1.1.0"}}', '.pnpmfile.cjs': '' });
  await run(['rm', `${none}/.pnpmfile.cjs`], { cwd: '/' });
  const install = `pnpm install --registry ${REGISTRY}`;
  r = await sh(none, install);
  assert.equal(r.status, 0, `${install}: ${report(r)}`);
  for (const time of ['the first', 'the second']) {
    r = await sh(none, `${time === 'the first' ? 'rm pnpm-lock.yaml; ' : ''}${install} --frozen-lockfile`);
    assert.equal(r.status, 1, `--frozen-lockfile without a lockfile, ${time} time: ${report(r)}`);
    assert.equal(await read(`${none}/pnpm-lock.yaml`), null, `--frozen-lockfile writes no lockfile, ${time} time`);
  }
  await leaveNothing(ctx, locked, own, none);
  console.log('lockfile: pnpm-lock.yaml is byte for byte the one native pnpm has written since 12.9.1, and --frozen-lockfile keeps it');
}
