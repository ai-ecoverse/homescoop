import { canReplacePnpm, withPrevious } from './lib/previous.mjs';
import { leaveNothing, packageSet, report, responder } from './lib/registry.mjs';

const { packages, add, integrity } = packageSet();
for (const version of ['1.0.0', '1.1.0', '1.2.0']) add('@scope/agent', version, { dependencies: { shared: '^1.0.0' }, engines: { node: '>=24' } }, { 'index.js': `module.exports = '${version}';\n` });
for (const version of ['1.0.0', '1.1.0', '1.2.0']) add('shared', version, {}, { 'index.js': `module.exports = '${version}';\n` });
add('@me/skill', '1.0.0', { dependencies: { shared: '1.0.0' } }, { 'SKILL.md': 'one\n' });
add('@me/skill', '1.1.0', { dependencies: { shared: '1.0.0' } }, { 'SKILL.md': 'one point one\n' });
add('mine', '1.0.0', { optionalDependencies: { 'only-linux': '1.0.0' } }, { 'index.js': "module.exports = 'mine';\n" });
add('only-linux', '1.0.0', { os: ['linux'], cpu: ['x64'] });

const FLAGS = ['--ignore-scripts', '--ignore-pnpmfile', '--config.userconfig=/dev/null'];
const RELAXED = ['pnpm', 'install', '--no-frozen-lockfile'];
const FENCE = "minimumReleaseAgeExclude:\n  - '@ai-ecoverse/*'\n";
const LOCKED = /^ {2}'?((?:@[^/\s]+\/)?[^@'\s]+)@([^'(\s]+)'?:\n {4}resolution: \{integrity: ([^,}\s]+)/gm;

const base = (agent, shared) => ({
  'package.json': { name: 'agent', private: true, dependencies: { '@scope/agent': agent } },
  'pnpm-lock.yaml': `lockfileVersion: '9.0'

settings:
  autoInstallPeers: true
  excludeLinksFromLockfile: false

importers:

  .:
    dependencies:
      '@scope/agent':
        specifier: ${agent}
        version: ${agent}

packages:

  '@scope/agent@${agent}':
    resolution: {integrity: ${integrity('@scope/agent', agent)}}
    engines: {node: '>=24'}

  shared@${shared}:
    resolution: {integrity: ${integrity('shared', shared)}}

snapshots:

  '@scope/agent@${agent}':
    dependencies:
      shared: ${shared}

  shared@${shared}: {}
`,
});

const locked = (lock) => new Map([...lock.matchAll(LOCKED)].map(([, name, version, sum]) => [`${name}@${version}`, sum]));
const sums = (...keys) => new Map(keys.map((key) => [key, integrity(key.slice(0, key.lastIndexOf('@')), key.slice(key.lastIndexOf('@') + 1))]));

export default async function (ctx) {
  if (!canReplacePnpm(ctx, 'layers')) return;
  const { run, write, read, assert, serve } = ctx;
  await serve(responder(packages, 'https://registry.npmjs.org/'));

  await withPrevious(ctx, '12.31.0-1', async ({ swapIn, what }) => {
    const pnpm = async (folder, argv, extra = []) => {
      const home = '/var/lib/slicc/user/home';
      const env = { HOME: home, XDG_CONFIG_HOME: `${home}/.config`, XDG_CACHE_HOME: `${home}/.cache`, PNPM_HOME: '/usr/local/share/pnpm', PATH: '/usr/local/share/pnpm/bin:/usr/local/bin:/usr/bin:/bin', NODE_OPTIONS: '' };
      const r = await run([...argv, ...FLAGS, ...extra], { cwd: folder, env });
      assert.equal(r.status, 0, `${what}: ${argv.join(' ')} in ${folder}: ${report(r)}`);
      return r;
    };
    const STORE = ['--config.store-dir=/opt/slicc/.store', '--config.verify-store-integrity=true'];
    const lay = async (folder, layer, { 'package.json': manifest, 'pnpm-lock.yaml': lock }) => {
      await write(`${folder}/package.json`, `${JSON.stringify({ ...manifest, dependencies: { ...manifest.dependencies, ...layer } }, null, 2)}\n`);
      await write(`${folder}/pnpm-lock.yaml`, lock);
      await write(`${folder}/pnpm-workspace.yaml`, FENCE);
      const r = await pnpm(folder, RELAXED, STORE);
      assert.match(r.stdout, /resolved \d+, reused \d+, downloaded \d+, added \d+/, `${what}: the progress line the installer reads: ${report(r)}`);
      return read(`${folder}/pnpm-lock.yaml`);
    };
    const installed = async (folder, name) => JSON.parse((await read(`${folder}/node_modules/${name}/package.json`)) ?? '{}').version;
    const layer = { '@me/skill': '^1.0.0', mine: '1.0.0' };

    await pnpm('/tmp', ['pnpm', 'store', 'path']);
    const first = await lay('/opt/agent', layer, base('1.0.0', '1.1.0'));
    assert.deepEqual(locked(first), sums('@me/skill@1.1.0', '@scope/agent@1.0.0', 'mine@1.0.0', 'only-linux@1.0.0', 'shared@1.0.0', 'shared@1.1.0'), 'a layer the old pnpm installs');
    const expected = await lay('/opt/reference', layer, base('1.0.0', '1.1.0')) && await lay('/opt/reference', layer, base('1.1.0', '1.1.0'));
    await write('/opt/user/package.json', '{"name":"slicc-user-packages","private":true,"dependencies":{}}\n');
    await write('/opt/user/pnpm-workspace.yaml', FENCE);
    await pnpm('/opt/user', ['pnpm', 'add', '@me/skill@1.0.0', 'mine']);
    const userLock = await read('/opt/user/pnpm-lock.yaml');

    await swapIn('new');
    const second = await lay('/opt/agent', layer, base('1.1.0', '1.1.0'));
    assert.equal(second, expected, `${what}: the new base lockfile with the user's packages on top gives the lockfile the old pnpm gives`);
    assert.deepEqual([await installed('/opt/agent', '@scope/agent'), await installed('/opt/agent', '@me/skill'), await installed('/opt/agent', 'mine')], ['1.1.0', '1.1.0', '1.0.0'], `${what}: the base moves on, the user's packages stay`);
    assert.equal(await read('/opt/agent/node_modules/@scope/agent/index.js'), "module.exports = '1.1.0';\n");
    assert.equal(await installed('/opt/agent', 'only-linux'), undefined, 'the optional package for Linux is skipped');
    assert.ok(['1.1.0', undefined].includes(await installed('/opt/agent/node_modules/@scope/agent', 'shared')) && locked(second).has('shared@1.1.0') && !locked(second).has('shared@1.2.0'), `${what}: --no-frozen-lockfile keeps the versions of the base lockfile`);

    const pinned = await lay('/opt/agent', { ...layer, '@scope/agent': '1.0.0' }, base('1.2.0', '1.2.0'));
    assert.equal(await installed('/opt/agent', '@scope/agent'), '1.0.0', "a user's pin of a base package wins");
    assert.ok(locked(pinned).has('@scope/agent@1.0.0') && !locked(pinned).has('@scope/agent@1.2.0'), 'also in the lockfile');

    await pnpm('/opt/user', RELAXED);
    assert.equal(await read('/opt/user/pnpm-lock.yaml'), userLock, `${what}: /opt/user keeps its lockfile`);
    assert.deepEqual([await installed('/opt/user', '@me/skill'), await installed('/opt/user', 'mine')], ['1.0.0', '1.0.0'], 'and its packages');
    await pnpm('/opt/user', ['pnpm', 'add', '@me/skill@latest']);
    assert.equal(await read('/opt/user/node_modules/@me/skill/SKILL.md'), 'one point one\n', 'pnpm add updates a package the old pnpm added');
    await run(['rm', '-rf', '/opt/user/node_modules'], { cwd: '/' });
    await pnpm('/opt/user', RELAXED);
    assert.deepEqual([await installed('/opt/user', '@me/skill'), await installed('/opt/user', 'mine')], ['1.1.0', '1.0.0'], 'an install puts a lost node_modules back');
    await pnpm('/opt/user', ['pnpm', 'remove', 'mine']);
    assert.equal(await installed('/opt/user', 'mine'), undefined, 'pnpm remove deletes one');
    assert.deepEqual(JSON.parse(await read('/opt/user/package.json')).dependencies, { '@me/skill': '1.1.0' });
  });
  await leaveNothing(ctx, '/opt/agent', '/opt/reference', '/opt/user', '/opt/slicc', '/var/lib/slicc');
  console.log('layers: packages people add in /opt/agent and /opt/user survive a new base lockfile and the pnpm update');
}
