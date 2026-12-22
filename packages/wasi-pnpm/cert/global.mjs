import { REGISTRY, leaveNothing, packageSet, report, responder } from './lib/registry.mjs';

const { packages, add } = packageSet();
const greet = { slicc: { abi: 'wasi', commands: { greet: { script: 'greet.sh' } } } };
add('dep', '1.2.0', {}, { 'index.js': 'module.exports = "dep";\n' });
add('@scope/greet', '2.1.0', { ...greet, dependencies: { dep: '^1.0.0' } }, { 'greet.sh': '#!/bin/sh\necho greet 2.1.0\n' });
add('fresh', '1.0.0');
add('fresh', '1.1.0', {}, {}, { published: new Date().toISOString() });

const PNPM_HOMES = { root: '/usr/local/share/pnpm', bob: '/home/bob/.local/share/pnpm' };

export default async function (ctx) {
  const { run, assert, addUser, serve } = ctx;
  await serve(responder(packages));
  await addUser({ name: 'bob' });
  for (const [user, pnpmHome] of Object.entries(PNPM_HOMES)) {
    const sh = (line) => run(['bash', '-c', line], { cwd: '/tmp', user });
    const ok = async (line) => {
      const r = await sh(line);
      assert.equal(r.status, 0, `${user}: ${line}: ${report(r)}`);
      return r.stdout;
    };
    const installed = async () => {
      const text = await ok(`cd ${pnpmHome}/global/v11 && shopt -s nullglob && for d in *-*/; do echo "$(tr -d '\\n ' < $d/package.json)"; done`);
      return text.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line).dependencies);
    };

    assert.equal(await ok('echo $PNPM_HOME'), `${pnpmHome}\n`);
    await ok(`pnpm add -g @scope/greet@2.1.0 --config.minimum-release-age=0 --registry ${REGISTRY}`);
    assert.equal(await ok('greet'), 'greet 2.1.0\n', `${user}: the command runs`);
    assert.equal(await ok(`ls ${pnpmHome}/global`), 'v11\n', `${user}: the global folder is v11`);
    assert.deepEqual(await installed(), [{ '@scope/greet': '2.1.0' }], `${user}: one folder with a package.json that names the package`);
    const layout = await ok(`cd ${pnpmHome}/global/v11 && for l in *; do [ -L $l ] && echo "link $l $(readlink $l)"; done; stat -c %F *-*/node_modules/@scope/greet *-*/node_modules/@scope/greet/greet.sh`);
    assert.match(layout, /^link [0-9a-f]{64} [0-9a-f]+-[0-9a-f]+-\d+\ndirectory\nregular file\n$/, `${user}: a hash link to the folder, and the package's own files in it: ${layout}`);
    const lock = await ok(`cat ${pnpmHome}/global/v11/*-*/pnpm-lock.yaml`);
    assert.match(lock, /^lockfileVersion: '9\.0'\n[\s\S]*\n {2}'@scope\/greet@2\.1\.0':\n {4}resolution: \{integrity: sha512-/, `${user}: with its pnpm-lock.yaml: ${lock}`);
    assert.equal(await ok(`ls ${pnpmHome}/store/*/links 2>/dev/null | wc -l`), '0\n', `${user}: no global virtual store`);

    const listed = async () => (await ok('pnpm list -g --depth=0')).match(/[@\w/-]+@\d\S*/g) ?? [];
    await ok(`pnpm add -g fresh --registry ${REGISTRY}`);
    assert.deepEqual(await listed(), ['@scope/greet@2.1.0', 'fresh@1.0.0'], `${user}: a release of today waits for minimumReleaseAge`);
    await ok(`pnpm add -g fresh --config.minimum-release-age=0 --registry ${REGISTRY}`);
    assert.deepEqual(await listed(), ['@scope/greet@2.1.0', 'fresh@1.1.0'], `${user}: --config.minimum-release-age=0 takes it, in place of the old one`);
    assert.equal((await installed()).length, 2, `${user}: one folder per package`);

    await ok('pnpm remove -g @scope/greet');
    assert.deepEqual((await installed()).map(Object.keys), [['fresh']], `${user}: pnpm remove -g deletes the folder`);
    const gone = await sh('greet');
    assert.equal(gone.status, 127, `${user}: and the command: ${report(gone)}`);
    await ok('pnpm remove -g fresh');
    assert.deepEqual(await installed(), []);
    assert.equal(await ok(`ls ${pnpmHome}/global/v11 | wc -l`), '0\n', `${user}: nothing is left behind`);
  }
  await leaveNothing(ctx);
  console.log('global: pnpm add -g, list -g and remove -g in global/v11, as root and as bob');
}
