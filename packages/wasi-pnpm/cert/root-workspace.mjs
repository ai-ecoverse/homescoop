import { REGISTRY, leaveNothing, packageSet, report, responder } from './lib/registry.mjs';

const { packages, add } = packageSet();
add('dep', '1.0.0', {}, { 'index.js': "module.exports = 'dep';\n" });
add('second', '1.0.0', {}, { 'index.js': "module.exports = 'second';\n" });

const BASE_SET = '/node_modules/base-set-package';
const LIST = 'shopt -s globstar dotglob nullglob; files=(); for f in /node_modules/** /package.json /pnpm-lock.yaml /pnpm-workspace.yaml; do if [ -L "$f" ]; then echo "$f -> $(readlink "$f")"; elif [ -f "$f" ]; then files+=("$f"); elif [ -d "$f" ]; then echo "$f/"; fi; done; sha256sum "${files[@]}"; ls -A /';
const EVERY = ['add second', 'install', 'install -r', 'update', 'prune', 'dedupe', 'rebuild', 'remove second'];
const SOME = ['add second', 'prune', 'remove second'];
const STARTS = [
  { name: 'one', packages: '["."]', flags: { '-C': EVERY, '--dir': SOME, '--prefix': SOME } },
  { name: 'all', packages: '["**"]', flags: { '-C': SOME } },
];

export default async function (ctx) {
  const { run, write, read, assert, addUser, serve } = ctx;
  await serve(responder(packages));
  await addUser({ name: 'bob' });
  await write(`${BASE_SET}/package.json`, '{"name":"base-set-package","version":"1.0.0"}');
  await write(`${BASE_SET}/index.js`, '1\n');
  const everything = async (what) => {
    assert.equal(await read(`${BASE_SET}/index.js`), '1\n', `${what}: a file under /node_modules is still there`);
    const r = await run(['bash', '-c', LIST], { cwd: '/' });
    assert.equal(r.status, 0, `${what}: ls and bash work: ${report(r)}`);
    return r.stdout;
  };
  const before = await everything('before');
  assert.ok(before.includes(`  ${BASE_SET}/index.js\n`) && before.split('\n').length > 20, `the listing covers /node_modules: ${before.slice(0, 500)}`);

  const unchanged = async (what) => assert.equal(await everything(what), before, `${what}: every file under /node_modules is unchanged, and nothing is new in /`);

  for (const [user, home] of [['root', '/root'], ['bob', '/home/bob']]) {
    const sh = (cwd, line) => run(['bash', '-c', line], { cwd, user });
    const pnpm = async (cwd, args) => {
      const what = `${user}: in ${cwd}: pnpm ${args}`;
      const r = await sh(cwd, `pnpm ${args} --registry ${REGISTRY}`);
      assert.equal(await read(`${BASE_SET}/index.js`), '1\n', `${what}: a file under /node_modules is still there`);
      assert.equal(r.status, 0, `${what}: ${report(r)}`);
    };
    const fresh = async (dir) => assert.equal((await sh('/tmp', `rm -rf ${dir} && mkdir -p ${dir}`)).status, 0);

    for (const { name, packages: patterns, flags } of STARTS) {
      const inside = `${home}/${name}`;
      const there = `${home}/new`;
      await fresh(inside);
      assert.equal((await sh(inside, `echo 'packages: ${patterns}' > pnpm-workspace.yaml && echo '{"name":"${name}","version":"1.0.0"}' > package.json && mkdir -p sub/folder`)).status, 0);
      for (const [flag, commands] of Object.entries(flags)) {
        await fresh(there);
        await pnpm(inside, `${flag} ${there} add dep`);
        assert.equal(await read(`${there}/node_modules/dep/index.js`), "module.exports = 'dep';\n", `${user}: ${flag}: dep is installed in the new folder`);
        assert.deepEqual(JSON.parse(await read(`${there}/package.json`)).dependencies, { dep: '^1.0.0' }, `${user}: ${flag}: and in its package.json`);
        for (const args of commands) await pnpm(inside, `${flag} ${there} ${args}`);
        assert.equal(await read(`${there}/node_modules/dep/index.js`), "module.exports = 'dep';\n", `${user}: ${flag}: dep stays`);
        assert.equal(await read(`${there}/node_modules/second/index.js`), null, `${user}: ${flag}: second is gone`);
        await unchanged(`${user}: ${flag} from a workspace of ${patterns}`);
      }
      for (const args of ['purge', 'clean']) {
        await pnpm(inside, `-C ${there} install`);
        await pnpm(inside, `-C ${there} ${args}`);
        assert.equal(await read(`${there}/node_modules/dep/index.js`), null, `${user}: pnpm -C ${there} ${args} empties that folder's node_modules`);
      }
      assert.deepEqual((await sh(inside, 'ls -A')).stdout.trim().split('\n'), ['package.json', 'pnpm-workspace.yaml', 'sub'], `${user}: nothing is new in the workspace pnpm was started in`);
      await unchanged(`${user}: purge and clean`);
    }

    const below = `${home}/one/sub/folder`;
    for (const args of ['add dep --ignore-workspace-root-check', 'install', 'install -r', 'prune', 'dedupe']) await pnpm(below, args);
    assert.equal(await read(`${home}/one/node_modules/dep/index.js`), "module.exports = 'dep';\n", `${user}: a folder without a package.json belongs to the workspace above it`);
    await fresh(`${home}/alone`);
    await pnpm(`${home}/alone`, 'add dep');
    assert.equal(await read(`${home}/alone/node_modules/dep/index.js`), "module.exports = 'dep';\n", `${user}: a folder outside every workspace is its own project`);
    await unchanged(`${user}: a plain cd into a folder without a package.json`);
  }

  await write('/pnpm-workspace.yaml', `registry: ${REGISTRY}\n`);
  await write('/package.json', '{"name":"root","version":"1.0.0","dependencies":{"dep":"^1.0.0"}}');
  const inRoot = async (args) => {
    const r = await run(['pnpm', ...args], { cwd: '/' });
    assert.equal(r.status, 0, `in /: pnpm ${args.join(' ')}: ${report(r)}`);
    return r.stdout.trim();
  };
  assert.equal(await inRoot(['config', 'get', 'registry']), REGISTRY, 'a command in / still reads /pnpm-workspace.yaml');
  await inRoot(['install', '--lockfile-only']);
  assert.match(await read('/pnpm-lock.yaml'), /\n {2}dep@1\.0\.0:\n/, 'and works on /package.json and /pnpm-lock.yaml');
  assert.match(await inRoot(['list']), /root@1\.0\.0 \/\n[\s\S]*dep@1\.0\.0/, 'pnpm list in / lists them');
  await run(['rm', '/package.json', '/pnpm-lock.yaml', '/pnpm-workspace.yaml'], { cwd: '/' });
  await unchanged('in /');
  await leaveNothing(ctx, '/node_modules/base-set-package', '/root/one', '/root/all', '/root/new', '/root/alone', '/home/bob/one', '/home/bob/all', '/home/bob/new', '/home/bob/alone');
  console.log('root-workspace: pnpm takes / for a project or workspace only when it runs in /');
}
