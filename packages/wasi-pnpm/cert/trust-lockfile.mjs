import { REGISTRY, forgetRequests, leaveNothing, packageSet, report, requests, responder } from './lib/registry.mjs';

const { packages, add } = packageSet();
add('fresh', '1.1.0', {}, { 'index.js': "module.exports = 'fresh';\n" }, { published: new Date().toISOString() });

const TRUSTED = ['--frozen-lockfile', '--trust-lockfile'];

export default async function (ctx) {
  const { run, write, read, assert, addUser, serve } = ctx;
  await serve(responder(packages));
  await addUser({ name: 'bob' });
  const app = '/home/bob/trust';
  await write(`${app}/package.json`, '{"name":"app","version":"1.0.0","private":true,"dependencies":{"fresh":"1.1.0"}}');
  await run(['chown', '-R', 'bob', app], { cwd: '/' });
  const install = async (...args) => {
    await forgetRequests(ctx);
    const r = await run(['pnpm', 'install', ...args, '--registry', REGISTRY], { cwd: app, user: 'bob' });
    return { ...r, asked: await requests(ctx) };
  };
  const trusted = async (what) => {
    const r = await install(...TRUSTED);
    assert.equal(r.status, 0, `${what}: ${report(r)}`);
    assert.equal(await read(`${app}/node_modules/fresh/index.js`), "module.exports = 'fresh';\n", `${what}: fresh is installed`);
    return r;
  };
  const refused = async (what, ...args) => {
    const r = await install(...args);
    assert.notEqual(r.status, 0, `${what} checks the lockfile: ${report(r)}`);
    assert.match(`${r.stdout}${r.stderr}`, /minimumReleaseAge/, `${what} says why: ${report(r)}`);
  };

  const lock = await install('--lockfile-only', '--config.minimum-release-age=0');
  assert.equal(lock.status, 0, `a lockfile with a release of today: ${report(lock)}`);
  await refused('an install without --trust-lockfile', '--frozen-lockfile');
  await trusted('an install with --trust-lockfile');
  for (const again of ['a repeat install', 'a second repeat install']) {
    const r = await trusted(again);
    assert.deepEqual(r.asked, [], `${again} asks the registry for nothing`);
    assert.doesNotMatch(r.stdout, /Progress:/, `${again} finds nothing to do and reads no package: ${report(r)}`);
  }
  await refused('a plain install after one with --trust-lockfile');
  await refused('--no-trust-lockfile after one with --trust-lockfile', '--frozen-lockfile', '--no-trust-lockfile');
  await trusted('an install with --trust-lockfile after a refused one');
  await leaveNothing(ctx, app);
  console.log('trust-lockfile: a repeat install with --trust-lockfile is quick, and any install without it still checks the lockfile');
}
