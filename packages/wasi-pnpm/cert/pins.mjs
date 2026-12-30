import { canReplacePnpm, withPrevious } from './lib/previous.mjs';
import { REGISTRY, leaveNothing, packageSet, report, responder } from './lib/registry.mjs';

const { packages, add } = packageSet();
add('tiny', '1.0.0', {}, { 'index.js': "module.exports = 'tiny';\n" });
add('other', '1.0.0');
for (const version of ['9.15.0', '12.8.0', '12.9.1', '13.0.0']) add('pnpm', version, { bin: { pnpm: 'bin/pnpm.cjs' } }, { 'bin/pnpm.cjs': '' });

const engine = (version, onFail) => ({ devEngines: { packageManager: { name: 'pnpm', version, ...(onFail && { onFail }) } } });
const GO_ON = {
  'packageManager pnpm@12.8.0': { packageManager: 'pnpm@12.8.0' },
  'packageManager with a corepack hash': { packageManager: 'pnpm@12.8.0+sha512.abc123' },
  'devEngines ~12.9.0': engine('~12.9.0', 'download'),
  'devEngines >=11 <12.10, no onFail': engine('>=11 <12.10'),
};
const REFUSED = {
  'packageManager pnpm@9.15.0': [{ packageManager: 'pnpm@9.15.0' }, /ERR_PNPM_UNSUPPORTED_RUNTIME[\s\S]*pnpm v9\.15\.0[\s\S]*npm_config_manage_package_manager_versions=false/],
  'packageManager pnpm@13.0.0': [{ packageManager: 'pnpm@13.0.0' }, /ERR_PNPM_UNSUPPORTED_RUNTIME[\s\S]*pnpm v13\.0\.0/],
  'devEngines 12.9.1, onFail error': [engine('12.9.1', 'error'), /ERR_PNPM_BAD_PM_VERSION[\s\S]*12\.9\.1/],
  'packageManager yarn@4.9.0': [{ packageManager: 'yarn@4.9.0' }, /ERR_PNPM_OTHER_PM_EXPECTED[\s\S]*yarn/],
};

export default async function (ctx) {
  const { run, write, read, assert, addUser, serve } = ctx;
  await serve(responder(packages));
  await addUser({ name: 'bob' });
  const bob = (dir, line) => run(['bash', '-c', line], { cwd: dir, user: 'bob', env: { pnpm_config_registry: REGISTRY } });
  const flat = (text) => text.replace(/\s+/g, ' ');

  const current = (await run(['pnpm', '--version'], { cwd: '/tmp' })).stdout.trim();
  const warns = async (what, dir, wanted, line) => {
    const r = await bob(dir, line);
    assert.equal(r.status, 0, `${what}: ${line}: ${report(r)}`);
    const warning = `This project is configured to use ${wanted} of pnpm. Your current pnpm is v${current}`;
    assert.equal(flat(r.stderr).split(warning).length - 1, 1, `${what}: ${line} warns once on stderr: ${report(r)}`);
    assert.ok(!flat(r.stdout).includes('is configured to use'), `${what}: ${line} keeps the warning off stdout: ${report(r)}`);
    return r.stdout;
  };

  let n = 0;
  const project = async (manifest) => {
    const dir = `/home/bob/pin-${n++}`;
    await write(`${dir}/package.json`, JSON.stringify({ name: 'pinned', version: '1.0.0', private: true, ...manifest }));
    await run(['chown', '-R', 'bob', dir], { cwd: '/' });
    return dir;
  };
  for (const [name, manifest] of Object.entries(GO_ON)) {
    const wanted = manifest.packageManager?.replace(/^pnpm@|\+.*$/g, '') ?? manifest.devEngines.packageManager.version;
    const dir = await project(manifest);
    await warns(name, dir, wanted, 'pnpm add tiny');
    assert.equal(await read(`${dir}/node_modules/tiny/index.js`), "module.exports = 'tiny';\n", name);
  }
  for (const [name, [manifest, error]] of Object.entries(REFUSED)) {
    const dir = await project(manifest);
    const before = await read(`${dir}/package.json`);
    for (const line of ['pnpm add tiny', 'pnpm install']) {
      const r = await bob(dir, line);
      assert.equal(r.status, 1, `${name}: ${line}: ${report(r)}`);
      assert.match(r.stderr, error, `${name}: ${line}: ${report(r)}`);
    }
    assert.equal(await read(`${dir}/package.json`), before, `${name}: package.json is untouched`);
    assert.equal(await read(`${dir}/pnpm-lock.yaml`), null, `${name}: no lockfile is written`);
  }

  if (canReplacePnpm(ctx, 'pins')) await withPrevious(ctx, '12.30.1-1', async ({ swapIn, root, what, upstream }) => {
    const goesOn = (dir, line) => warns(what, dir, upstream.old, line);
    const own = '/home/bob/own';
    await root(`mkdir ${own} && chown bob ${own}`);
    const r = await bob(own, 'pnpm init && pnpm pkg set scripts.hello="echo hello" && pnpm add tiny');
    assert.equal(r.status, 0, `the old pnpm makes a project: ${report(r)}`);
    assert.equal(JSON.parse(await read(`${own}/package.json`)).devEngines.packageManager.version, upstream.old, 'pinned to itself');

    await swapIn('new');
    for (const line of ['pnpm install', 'pnpm add other', 'pnpm install --frozen-lockfile --trust-lockfile', 'npm ls']) await goesOn(own, line);
    assert.match(await goesOn(own, 'pnpm run hello'), /^hello$/m);
    assert.deepEqual(Object.keys(JSON.parse(await goesOn(own, 'pnpm list --json'))[0].dependencies).sort(), ['other', 'tiny']);
    assert.equal(await goesOn(own, 'pnpm root'), `${own}/node_modules\n`);
    assert.equal(await goesOn(own, 'pnpm bin'), `${own}/node_modules/.bin\n`);
    assert.equal(JSON.parse(await read(`${own}/package.json`)).devEngines.packageManager.version, upstream.old, "pnpm leaves the project's pin alone");
  });
  await leaveNothing(ctx, '/home/bob/own', ...Array.from({ length: n }, (_, i) => `/home/bob/pin-${i}`));
  console.log('pins: a pin of another pnpm 12 warns and goes on; another major, onFail error and yarn are refused');
}
