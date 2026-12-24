import { leaveNothing, packageSet, report, responder } from './lib/registry.mjs';

const HOSTS = { 'http://mine.test/': 'mine', 'http://scoped.test/': 'scoped', 'http://folder.test/': 'folder' };
const NAMES = ['dep', 'other', '@me/tool'];

const servers = Object.entries(HOSTS).map(([url, from]) => {
  const { packages, add } = packageSet();
  for (const name of NAMES) for (const version of ['1.0.0', '1.1.0']) add(name, version, {}, { 'from.txt': `${from} ${version}\n` });
  return `[${JSON.stringify(new URL(url).host)}, ${responder(packages, url)}]`;
});
const registries = {
  toString: () => `(() => {
    const servers = new Map([${servers}]);
    window.certAsked = [];
    return async (req) => {
      const host = new URL(req.url).host;
      window.certAsked.push(JSON.stringify(req.headers ?? '').includes('cert-token') ? host + ' with the token' : host);
      return servers.get(host)?.(req) ?? { status: 502, body: 'unreachable' };
    };
  })()`,
};

const FOLDER = 'registry: http://folder.test/\nstoreDir: ./folder-store\ndangerouslyAllowAllBuilds: true\n';
const USER_SETTINGS = {
  '~/.npmrc': ['echo registry=http://mine.test/ > ~/.npmrc', 'rm ~/.npmrc'],
  'pnpm config set': ['(cd / && pnpm config set registry http://mine.test/)', '(cd / && pnpm config delete registry)'],
  'an exported pnpm_config_registry': ['export pnpm_config_registry=http://mine.test/', 'true'],
};

export default async function (ctx) {
  const { run, assert, addUser, serve, page } = ctx;
  await serve(registries);
  await addUser({ name: 'bob' });
  for (const user of ['root', 'bob']) {
    const sh = async (line) => {
      await page.evaluate(() => { window.certAsked.length = 0; });
      const r = await run(['bash', '-c', line], { cwd: '/tmp', user, env: { PNPM_CONFIG_FETCH_RETRIES: '0' } });
      return { ...r, asked: [...new Set(await page.evaluate(() => window.certAsked))].sort() };
    };
    const ok = async (what, line) => {
      const r = await sh(line);
      assert.equal(r.status, 0, `${user}: ${what}: ${report(r)}`);
      return r;
    };
    const from = async (name) => (await ok(`${name} is installed`, `cat $PNPM_HOME/global/v11/*-*/node_modules/${name}/from.txt`)).stdout.trim();
    const folder = async () => (await ok('the folder', 'cd ~/folder && ls -A')).stdout.trim().split('\n');

    await ok('a folder with settings of its own', `mkdir -p ~/folder && cd ~/folder && printf '${FOLDER.replaceAll('\n', '\\n')}' > pnpm-workspace.yaml && echo '{"name":"folder","version":"1.0.0"}' > package.json`);
    const before = await folder();

    for (const [where, [set, unset]] of Object.entries(USER_SETTINGS)) {
      for (const add of ['pnpm add -g dep@1.0.0', 'npm i -g dep@1.0.0']) {
        const what = `${add} takes the settings from ${where}`;
        const r = await ok(what, `${set} && cd ~/folder && rm -rf ~/.cache/pnpm && ${add}; rc=$?; ${unset}; exit $rc`);
        assert.deepEqual([await from('dep'), r.asked], ['mine 1.0.0', ['mine.test']], `${user}: ${what}`);
        await ok('pnpm remove -g', 'cd ~/folder && pnpm remove -g dep');
      }
    }

    await ok('a user .npmrc with a scope and its token', "printf '%s\\n' registry=http://mine.test/ @me:registry=http://scoped.test/ //scoped.test/:_authToken=cert-token > ~/.npmrc");
    const scoped = await ok('a scoped package', 'cd ~/folder && pnpm add -g @me/tool@1.0.0');
    assert.deepEqual([await from('@me/tool'), scoped.asked], ['scoped 1.0.0', ['scoped.test with the token']], `${user}: a scoped package comes with the user's own settings`);
    await ok('a second global package', 'cd ~/folder && npm install -g dep@1.0.0 other');
    assert.deepEqual((await ok('pnpm update -g', 'cd ~/folder && pnpm update -g --latest dep')).asked, ['mine.test'], `${user}: pnpm update -g`);
    assert.equal(await from('dep'), 'mine 1.1.0', `${user}: pnpm update -g`);
    const outdated = await sh('cd ~/folder && pnpm outdated -g');
    assert.ok(!outdated.asked.includes('folder.test'), `${user}: pnpm outdated -g: ${outdated.asked}`);
    for (const what of ['list', 'root', 'bin', 'prefix']) {
      const here = await ok(`pnpm ${what} -g`, `cd ~/folder && pnpm ${what} -g`);
      const elsewhere = await ok(`pnpm ${what} -g elsewhere`, `pnpm ${what} -g`);
      assert.deepEqual([here.stdout, here.asked], [elsewhere.stdout, []], `${user}: pnpm ${what} -g says the same in every folder`);
    }
    for (const [get, url] of [['pnpm config get registry -g', 'http://mine.test/'], ['npm config get registry -g', 'http://mine.test/'], ['pnpm config get registry', 'http://folder.test/']]) {
      assert.equal((await ok(get, `cd ~/folder && ${get}`)).stdout, `${url}\n`, `${user}: ${get} in a folder with a registry of its own`);
    }
    const store = await ok('the store', 'ls -d $PNPM_HOME/store/v11-wasm/files');
    assert.match(store.stdout, /v11-wasm\/files\n$/, `${user}: the packages are in the user's store`);
    assert.deepEqual(await folder(), before, `${user}: a global command writes nothing into the folder`);

    const plugin = "configDependencies:\\n  dep: 1.0.0+sha512-AAAA\\n";
    for (const [what, file, text] of [
      ['config dependencies', 'pnpm-workspace.yaml', plugin],
      ['a broken pnpm-workspace.yaml', 'pnpm-workspace.yaml', 'packages: [\\n'],
      ['a pnpmfile', '.pnpmfile.cjs', 'module.exports = { hooks: { updateConfig: (config) => config } }\\n'],
    ]) {
      await ok(what, `mkdir -p ~/plain && rm -rf ~/plain && mkdir ~/plain && cd ~/plain && printf '${text}' > ${file}`);
      const r = await ok(`${what} in the folder`, 'cd ~/plain && pnpm add -g other@1.0.0 && pnpm list -g && pnpm root -g && ls -A');
      assert.match(r.stdout, new RegExp(`\\n${file.replaceAll('.', '\\.')}\\n$`), `${user}: ${what} in the folder: nothing new there: ${report(r)}`);
    }
    await ok('pnpm remove -g', 'cd ~/folder && pnpm remove -g dep other @me/tool');

    const project = await ok('a project install in the same folder', 'cd ~/folder && pnpm add dep@1.0.0 && cat node_modules/dep/from.txt');
    assert.match(project.stdout, /\nfolder 1\.0\.0\n$/, `${user}: a project install uses the project's settings: ${report(project)}`);
    assert.deepEqual(project.asked, ['folder.test'], `${user}: a project install uses the project's settings`);
    await ok('cleanup', 'rm -rf ~/folder ~/plain ~/.npmrc');
  }
  await leaveNothing(ctx);
  console.log('global-settings: -g commands use the user\'s settings in every folder; a project install uses the project\'s');
}
