import { REGISTRY, leaveNothing, packageSet, report, responder } from './lib/registry.mjs';

const { packages, add } = packageSet();
add('partly-dated', '1.0.0', {}, {}, { published: null });
add('partly-dated', '1.1.0');
add('partly-dated', '1.2.0', {}, {}, { published: new Date().toISOString() });

export default async function (ctx) {
  const { run, write, read, assert, addUser, serve } = ctx;
  await serve(responder(packages));
  await addUser({ name: 'bob' });
  const home = '/home/bob/undated';
  const installs = async (name, age, wanted) => {
    const app = `${home}/${name}`;
    await write(`${app}/package.json`, '{"name":"app","version":"1.0.0","dependencies":{"partly-dated":"^1.0.0"}}');
    await run(['chown', '-R', 'bob', home], { cwd: '/' });
    const r = await run(['pnpm', 'install', '--registry', REGISTRY], { cwd: app, user: 'bob', env: { pnpm_config_minimum_release_age: String(age) } });
    assert.equal(r.status, 0, `minimumReleaseAge ${age}: ${report(r)}`);
    assert.equal(JSON.parse(await read(`${app}/node_modules/partly-dated/package.json`)).version, wanted, `minimumReleaseAge ${age} holds back a release of today although the registry leaves out another version's date`);
    return r.stdout + r.stderr;
  };
  await installs('day', 1440, '1.1.0');
  assert.match(await installs('ages', 99999999999, '1.0.0'), /no publish time for version 1\.0\.0/, 'and says so when it takes a version without a date');

  const sh = (line) => run(['bash', '-c', line], { cwd: home, user: 'bob' });
  let r = await sh("pnpm config set minimumReleaseAgeExclude '@example/*'");
  assert.notEqual(r.status, 0, `pnpm config set refuses a plain value for a list: ${report(r)}`);
  assert.match(r.stdout + r.stderr, /ERR_PNPM_CONFIG_SET_LIST_AS_PLAIN_VALUE/);
  r = await sh('pnpm root');
  assert.equal(r.status, 0, `the next command still works: ${report(r)}`);
  await leaveNothing(ctx, home);
  console.log('undated: a registry that leaves out some dates does not turn minimumReleaseAge off, and neither does a huge age');
}
