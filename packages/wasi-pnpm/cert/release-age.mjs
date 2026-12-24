import { leaveNothing, packageSet, report, responder } from './lib/registry.mjs';

const { packages, add } = packageSet();
const today = { published: new Date().toISOString() };
for (const name of ['fresh', '@ai-ecoverse/fresh']) {
  add(name, '1.0.0');
  add(name, '1.1.0', {}, {}, today);
}
const EXEMPT = `pnpm config set --location=global --json minimumReleaseAgeExclude '["@ai-ecoverse/*"]'`;
const HOMES = { carol: '/home/carol', root: '/root' };

export default async function (ctx) {
  const { run, write, read, assert, addUser, serve, npmName } = ctx;
  await serve(responder(packages, 'https://registry.npmjs.org/'));
  await addUser({ name: 'carol' });
  await write('/home/carol/.config/pnpm/config.yaml', 'minimumReleaseAge: 1440\n');
  await run(['chown', '-R', 'carol', '/home/carol/.config'], { cwd: '/' });

  for (const [user, home] of Object.entries(HOMES)) {
    const app = `${home}/release-age`;
    const sh = (line, cwd = app) => run(['bash', '-c', line], { cwd, user });
    const ok = async (line, cwd) => {
      const r = await sh(line, cwd);
      assert.equal(r.status, 0, `${user}: ${line}: ${report(r)}`);
      return r;
    };
    const has = async (wanted, what) => {
      const listed = (await ok('pnpm list -g --depth=0')).stdout.match(/\S*fresh@\S+/g);
      assert.deepEqual(listed, [wanted], `${user}: ${what}`);
    };
    const printed = (text) => {
      const command = /; to install (?:it|one): (npm i .+)$/m.exec(text)?.[1];
      assert.ok(command, `${user}: a command to install a fresh release: ${text}`);
      return command.replace(/(pkg|fresh)@x\.y\.z/, 'fresh@1.1.0');
    };
    await ok(`mkdir -p ${app}`, home);
    await ok("echo '{}' > package.json");

    const plain = await ok('npm i -g fresh');
    await has('fresh@1.0.0', 'a release of today waits');
    if (user === 'carol') {
      const pinned = await sh('npm i -g fresh@1.1.0');
      assert.equal(pinned.status, 1, `pnpm refuses a pinned release of today where minimumReleaseAge is set: ${report(pinned)}`);
      assert.match(pinned.stderr, /ERR_PNPM_NO_MATURE_MATCHING_VERSION/);
    }
    const taken = await ok(printed(plain.stderr));
    await has('fresh@1.1.0', 'the command npm printed installs it');
    assert.doesNotMatch(taken.stderr, /not latest/);
    await ok('pnpm remove -g fresh');

    const npx = await sh('npx fresh');
    assert.equal(npx.status, 127);
    await ok(printed(npx.stderr));
    await has('fresh@1.1.0', 'so does the one npx printed');
    await ok('pnpm remove -g fresh');

    await ok(printed((await ok('npm help')).stdout));
    for (const again of ['npm i', 'npm ci']) {
      await ok(`rm -rf node_modules && ${again}`);
      assert.equal(JSON.parse(await read(`${app}/node_modules/fresh/package.json`)).version, '1.1.0', `${user}: the one from npm help, and then ${again}`);
    }

    await ok('npm i -g @ai-ecoverse/fresh');
    await has('@ai-ecoverse/fresh@1.0.0', '@ai-ecoverse packages wait too');
    await ok(EXEMPT);
    const exempt = await ok('npm i -g @ai-ecoverse/fresh');
    await has('@ai-ecoverse/fresh@1.1.0', "and don't after the README's command");
    assert.doesNotMatch(exempt.stderr, /not latest/, `${user}: npm has nothing to say about it`);
    await ok('pnpm remove -g @ai-ecoverse/fresh');
    await ok('pnpm config delete --location=global minimumReleaseAgeExclude');
  }
  assert.ok((await read(`/node_modules/${npmName}/README.md`)).includes(EXEMPT), 'the README names the command this spec runs');
  await leaveNothing(ctx, '/home/carol', '/root/release-age');
  console.log('release-age: the commands npm, npx and the README print install a release of today, as a normal user and as root');
}
