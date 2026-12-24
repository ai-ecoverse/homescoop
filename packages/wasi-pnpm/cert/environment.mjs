import { REGISTRY, leaveNothing, packageSet, report, responder } from './lib/registry.mjs';

const { packages, add } = packageSet();
add('app-lib', '1.0.0', { dependencies: { 'its-dep': '1.0.0' } }, { 'index.js': "module.exports = 'app-lib';\n" });
add('its-dep', '1.0.0', {}, { 'index.js': "module.exports = 'its-dep';\n" });

const PRESETS = [
  ['node-linker', 'hoisted', 'isolated'],
  ['package-import-method', 'copy', 'auto'],
  ['ignore-scripts', 'true', 'false'],
  ['update-notifier', 'false', 'true'],
];

export default async function (ctx) {
  const { run, write, assert, addUser, serve } = ctx;
  await serve(responder(packages));
  await addUser({ name: 'bob' });
  const home = '/home/bob/environment';
  await write(`${home}/nested/package.json`, JSON.stringify({ name: 'nested', version: '1.0.0', scripts: Object.fromEntries(PRESETS.map(([setting]) => [setting, `pnpm config get ${setting}`])) }));
  await run(['chown', '-R', 'bob', home], { cwd: '/' });
  const bob = (argv, env = {}, cwd = home) => run(argv, { cwd, user: 'bob', env });

  for (const [setting, preset, users] of PRESETS) {
    const lower = `pnpm_config_${setting.replaceAll('-', '_')}`;
    const upper = lower.toUpperCase();
    const get = ['pnpm', 'config', 'get', setting];
    const sh = (line) => ['bash', '-c', line];
    const reads = async (wanted, what, argv, env, cwd) => {
      const r = await bob(argv, env, cwd);
      assert.equal(r.status, 0, `${setting}, ${what}: ${report(r)}`);
      assert.equal(r.stdout.trim().split('\n').at(-1), wanted, `${setting}, ${what}`);
    };
    await reads(preset, 'nobody sets it', get);
    await reads(preset, 'nobody sets it, npm', ['npm', 'config', 'get', setting]);
    await reads(preset, 'nobody sets it, in a script', ['pnpm', '--silent', 'run', setting], {}, `${home}/nested`);
    for (const name of [upper, lower]) {
      await reads(users, `the user sets ${name}`, get, { [name]: users });
      await reads(users, `the user sets ${name}, npm`, ['npm', 'config', 'get', setting], { [name]: users });
      await reads(users, `the user exports ${name} in bash`, sh(`export A=1 ${name}=${users} z=2; ${get.join(' ')}`));
      await reads(users, `the user exports ${name} in bash, npm`, sh(`export A=1 ${name}=${users} z=2; npm config get ${setting}`));
      await reads(users, `the user sets ${name} for one command`, sh(`${name}=${users} ${get.join(' ')}`));
      await reads(users, `the user sets ${name}, in a script`, ['pnpm', '--silent', 'run', setting], { [name]: users }, `${home}/nested`);
    }
    await reads(preset, `an empty ${lower}`, get, { [lower]: '' });
  }

  for (const [what, line, linker] of [
    ['nobody sets the linker', 'pnpm install', 'hoisted'],
    ['nobody sets the linker, npm', 'npm install', 'hoisted'],
    ['pnpm_config_node_linker=isolated', 'export pnpm_config_node_linker=isolated; pnpm install', 'isolated'],
  ]) {
    const app = `${home}/${linker}-${line.includes('npm install') && !line.includes('pnpm') ? 'npm' : 'pnpm'}`;
    await write(`${app}/package.json`, '{"name":"app","version":"1.0.0","dependencies":{"app-lib":"1.0.0"}}');
    await run(['chown', '-R', 'bob', app], { cwd: '/' });
    const r = await bob(['bash', '-c', `${line} --registry ${REGISTRY}`], {}, app);
    assert.equal(r.status, 0, `${what}: ${report(r)}`);
    assert.equal((await bob(['cat', 'node_modules/app-lib/index.js'], {}, app)).stdout, "module.exports = 'app-lib';\n", what);
    const found = (await bob(['bash', '-c', 'shopt -s nullglob dotglob; cd node_modules; [ -d its-dep ] && echo hoisted; [ -d .pnpm/its-dep@1.0.0 ] && echo isolated'], {}, app)).stdout.trim();
    assert.equal(found, linker, `${what}: where its-dep is`);
  }
  await leaveNothing(ctx, home);
  console.log("environment: a user's pnpm_config_* or PNPM_CONFIG_* variable wins over the package's, and the linker is hoisted when nobody sets one");
}
