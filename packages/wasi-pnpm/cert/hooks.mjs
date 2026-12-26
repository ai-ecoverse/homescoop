import { REGISTRY, leaveNothing, packageSet, report, responder } from './lib/registry.mjs';

const { packages, add } = packageSet();
const RAN = '/home/bob/hooks-ran';
const marks = (who) => Object.fromEntries(['preinstall', 'install', 'postinstall', 'prepare'].map((name) => [name, `echo ${who}-${name} >> ${RAN}`]));
add('dep', '1.0.0', { scripts: marks('dep') });

const hooked = (name, body = `echo ${name}`) => ({ [`pre${name}`]: `echo pre-${name}`, [name]: body, [`post${name}`]: `echo post-${name}` });
const SCRIPTS = {
  ...hooked('build'),
  ...hooked('test'),
  ...hooked('x'),
  prebad: 'echo pre-bad; exit 3',
  bad: 'echo bad',
  worse: 'echo worse; exit 4',
  postworse: 'echo post-worse',
};

export default async function (ctx) {
  const { run, write, read, assert, addUser, serve } = ctx;
  await serve(responder(packages));
  await addUser({ name: 'bob' });
  const app = '/home/bob/hooks';
  const configured = '/home/bob/hooks-configured';
  const project = JSON.stringify({ name: 'app', version: '1.0.0', private: true, scripts: { ...marks('app'), ...SCRIPTS }, dependencies: { dep: '1.0.0' } });
  for (const folder of [app, configured]) await write(`${folder}/package.json`, project);
  await write(`${configured}/pnpm-workspace.yaml`, 'ignoreScripts: true\n');
  await run(['chown', '-R', 'bob', app, configured], { cwd: '/' });
  const sh = (line, cwd = app) => run(['bash', '-c', line], { cwd, user: 'bob' });
  const lines = (r) => r.stdout.split('\n').filter((line) => /^(pre-|post-)?(build|test|x|bad|worse)$/.test(line));
  const prints = async (line, wanted, status = 0, cwd) => {
    const r = await sh(line, cwd);
    assert.equal(r.status, status, `${line}: ${report(r)}`);
    assert.deepEqual(lines(r), wanted, `${line} runs these scripts, in this order: ${report(r)}`);
  };

  for (const folder of [app, configured]) {
    for (const line of ['pnpm install', 'npm install', 'rm -rf node_modules && npm ci']) {
      const r = await sh(`${line} --registry ${REGISTRY}`, folder);
      assert.equal(r.status, 0, `${line}: ${report(r)}`);
    }
  }
  assert.equal(await read(`${app}/node_modules/dep/package.json`).then((text) => JSON.parse(text).version), '1.0.0');

  const all = (name) => [`pre-${name}`, name, `post-${name}`];
  await prints('pnpm run build', all('build'));
  await prints('npm run build', all('build'));
  await prints('pnpm test', all('test'));
  await prints('npm test', all('test'));
  await prints('npm run x', all('x'));
  await prints('pnpm x', all('x'));
  await prints('pnpm run bad', ['pre-bad'], 3);
  await prints('npm run bad', ['pre-bad'], 3);
  await prints('pnpm run worse', ['worse'], 4);
  await prints('pnpm_config_ignore_scripts=false pnpm run build', all('build'));
  assert.equal(await read(RAN), null, 'no install script of the project or of a dependency ran');

  for (const line of [
    'pnpm_config_ignore_scripts=true pnpm run build',
    'export A=1 pnpm_config_ignore_scripts=true; npm run build',
    'pnpm --ignore-scripts run build',
    'pnpm --config.ignore-scripts=true run build',
  ]) await prints(line, ['build']);
  await prints('pnpm run build', ['build'], 0, configured);
  await prints('npm test', ['test'], 0, configured);
  await sh('mkdir -p ~/.config/pnpm && echo "ignoreScripts: true" > ~/.config/pnpm/config.yaml');
  await prints('pnpm_config_verify_deps_before_run=false pnpm run build', ['build']);
  await leaveNothing(ctx, app, configured, '/home/bob/.config/pnpm');
  console.log("hooks: pre and post scripts run around pnpm run, npm run and npm test, a failing one ends the run with its exit code, and nobody's install scripts run; someone who sets ignoreScripts themselves gets only the named script");
}
