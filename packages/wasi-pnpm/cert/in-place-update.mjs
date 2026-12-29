import { canReplacePnpm, withPrevious } from './lib/previous.mjs';
import { REGISTRY, forgetRequests, holdTarballs, leaveNothing, packageSet, releaseTarballs, report, requests, responder } from './lib/registry.mjs';

const COUNT = 30;

const { packages, add } = packageSet();
const names = Array.from({ length: COUNT }, (_, i) => `dep-${String(i).padStart(2, '0')}`);
for (const [i, name] of names.entries()) {
  const dependencies = i % 3 === 0 && i + 1 < COUNT ? { [names[i + 1]]: '^1.0.0' } : {};
  add(name, '1.0.0', { dependencies }, { 'index.js': `module.exports = '${name}';\n`, 'lib/a.js': `module.exports = '${name}/a';\n` });
}
add('later', '1.0.0', { dependencies: { 'dep-00': '^1.0.0' } }, { 'index.js': "module.exports = 'later';\n" });
for (const tool of ['tool-one', 'tool-two']) add(tool, '1.0.0', { slicc: { abi: 'wasi', commands: { [tool]: { script: 'run.sh' } } } }, { 'run.sh': `#!/bin/sh\necho ${tool} runs\n` });

const tarballsOf = (paths) => paths.filter((path) => path.endsWith('.tgz'));

export default async function (ctx) {
  if (!canReplacePnpm(ctx, 'in-place-update')) return;
  const { run, write, read, assert, addUser, serve } = ctx;
  await serve(responder(packages));
  await addUser({ name: 'bob' });
  const bob = (dir, line) => run(['bash', '-c', line], { cwd: dir, user: 'bob' });
  const all = Object.fromEntries(names.map((name) => [name, '^1.0.0']));
  const install = `pnpm install --registry ${REGISTRY}`;

  await withPrevious(ctx, '12.31.0-1', async ({ swapIn, root, what, upstream }) => {
    const ok = async (dir, line, why) => {
      const r = await bob(dir, line);
      assert.equal(r.status, 0, `${what}: ${why}: ${line}: ${report(r)}`);
      return r.stdout;
    };
    const project = async (dir) => {
      await write(`${dir}/package.json`, JSON.stringify({ name: 'app', version: '1.0.0', private: true, dependencies: all }));
      await root(`chown -R bob ${dir}`);
    };
    const complete = async (dir, why) => {
      for (const name of names) assert.equal(await read(`${dir}/node_modules/${name}/lib/a.js`), `module.exports = '${name}/a';\n`, `${what}: ${why}: ${name}`);
    };
    const globals = async (why) => (await ok('/tmp', 'pnpm list -g --depth=0', why)).match(/tool-\w+@\d\S*/g) ?? [];
    const globalFolder = (name) => ok('/tmp', `cd $PNPM_HOME/global/v11 && for d in *-*; do if [ -d $d/node_modules/${name} ]; then echo $d; cat $d/package.json $d/pnpm-lock.yaml; fi; done`, `${name}'s folder`);

    const before = '/home/bob/before';
    await project(before);
    await ok(before, install, 'an install before the update');
    await complete(before, 'an install before the update');
    const lock = await read(`${before}/pnpm-lock.yaml`);
    await ok('/tmp', `pnpm add -g tool-one --registry ${REGISTRY}`, 'a global package before the update');
    const toolOne = await globalFolder('tool-one');
    const index = (why) => ok('/tmp', 'head -c 15 ~/.local/share/pnpm/store/v*/index.db', why);
    assert.equal(await index('the store index before the update'), 'SQLite format 3', `${what}: the store index is a SQLite database`);

    const during = '/home/bob/during';
    await project(during);
    await root('rm -rf /home/bob/.local/share/pnpm/store /home/bob/.cache/pnpm');
    await forgetRequests(ctx);
    await holdTarballs(ctx);
    const running = bob(during, install);
    for (const until = Date.now() + 60_000; tarballsOf(await requests(ctx)).length === 0;) {
      assert.ok(Date.now() < until, 'the install before the update asks for a tarball within 60 s');
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    await swapIn('new');
    await releaseTarballs(ctx);
    const ended = await running;
    assert.equal(ended.status, 0, `${what}: the install that was running ends well: ${report(ended)}`);
    assert.match(ended.stdout, new RegExp(`using pnpm v${upstream.old}`), `${what}: and is still the old pnpm: ${report(ended)}`);
    await complete(during, 'the install that was running');

    await forgetRequests(ctx);
    await ok(during, install, 'a repeat install of the project the old pnpm installed');
    await ok(before, `rm -rf node_modules && ${install} --frozen-lockfile`, 'a reinstall from the old pnpm\'s store and lockfile');
    await complete(before, 'a reinstall');
    assert.deepEqual(tarballsOf(await requests(ctx)), [], `${what}: the new pnpm uses the old one's store and node_modules, and downloads no package again`);
    await ok(before, 'rm -rf node_modules && pnpm install --offline --frozen-lockfile --trust-lockfile', 'the same offline');
    assert.equal(await read(`${before}/pnpm-lock.yaml`), lock, `${what}: the lockfile is unchanged`);
    await ok(before, `pnpm add later --registry ${REGISTRY}`, 'an install after the update');
    assert.deepEqual(tarballsOf(await requests(ctx)), ['later/-/later-1.0.0.tgz'], `${what}: only the new package is downloaded`);
    assert.deepEqual(await globals('the old pnpm\'s global package'), ['tool-one@1.0.0']);
    assert.equal(await ok('/tmp', 'tool-one', 'its command'), 'tool-one runs\n');
    await ok('/tmp', `pnpm add -g tool-two --registry ${REGISTRY}`, 'a second global package');
    assert.deepEqual(await globals('both'), ['tool-one@1.0.0', 'tool-two@1.0.0']);
    assert.equal(await globalFolder('tool-one'), toolOne, `${what}: tool-one's folder is unchanged`);

    await swapIn('old');
    await forgetRequests(ctx);
    await ok(before, install, 'a repeat install after a downgrade');
    await ok(before, 'rm -rf node_modules && pnpm install --offline --frozen-lockfile --trust-lockfile', 'a reinstall after a downgrade');
    await complete(before, 'a reinstall after a downgrade');
    assert.equal(await read(`${before}/node_modules/later/index.js`), "module.exports = 'later';\n", `${what}, and back: the old pnpm reads what the new one wrote into the store index`);
    assert.deepEqual(tarballsOf(await requests(ctx)), [], `${what}, and back: the old pnpm uses the new one's store and node_modules`);
    assert.deepEqual(await globals('after a downgrade'), ['tool-one@1.0.0', 'tool-two@1.0.0']);
    await ok('/tmp', 'pnpm remove -g tool-two', 'the old pnpm removes the new one\'s global package');

    await swapIn('new');
    assert.deepEqual(await globals('at the end'), ['tool-one@1.0.0']);
    await ok('/tmp', 'pnpm remove -g tool-one', 'the new pnpm removes the old one\'s global package');
    await leaveNothing(ctx, before, during);
    console.log(`in-place-update: ${what}: installs before, during and after it, and after a downgrade, share one store, lockfile and global folder`);
  });
}
