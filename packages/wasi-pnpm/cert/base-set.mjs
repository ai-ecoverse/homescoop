import { LOCKFILE, PROJECT, integrity, packages } from './lib/lockfile-project.mjs';
import { packageSet, forgetRequests, leaveNothing, report, requests, responder } from './lib/registry.mjs';

const INSTALL = ['pnpm', 'install', '--frozen-lockfile', '--trust-lockfile', '--registry', 'http://registry.test/'];
const PROGRAM = [
  '#!/bin/sh',
  'here=/opt/base/node_modules/@scope/cli',
  'read -r first < "$here/version.txt"',
  'echo "$first" > /tmp/base-running',
  'while [ ! -e /tmp/base-stop ]; do read -r last < "$here/version.txt" && [ -n "$last" ] || last=torn; done 2>/dev/null',
  'read -r last < "$here/version.txt"',
  'echo "started with $first, ends with $last"',
  '',
].join('\n');

const next = packageSet();
next.add('@scope/cli', '2.1.0', { bin: { 'scope-cli': 'cli.sh' }, engines: { node: '^20.19.0 || >=22.12.0' } }, { 'cli.sh': PROGRAM, 'version.txt': '2.1.0\n' });
next.add('@scope/cli', '2.2.0', { bin: { 'scope-cli': 'cli.sh' }, engines: { node: '^20.19.0 || >=22.12.0' } }, { 'cli.sh': PROGRAM, 'version.txt': '2.2.0\n' });

const FIRST = LOCKFILE.replaceAll(integrity('@scope/cli', '2.1.0'), next.integrity('@scope/cli', '2.1.0'));
const SECOND = FIRST.replaceAll(next.integrity('@scope/cli', '2.1.0'), next.integrity('@scope/cli', '2.2.0')).replaceAll('2.1.0', '2.2.0');

export default async function (ctx) {
  const { run, write, read, assert, serve } = ctx;
  await serve(responder({ ...packages, ...next.packages }));
  const base = '/opt/base';
  for (const [file, text] of Object.entries(PROJECT)) await write(`${base}/${file}`, text);
  await write(`${base}/pnpm-lock.yaml`, FIRST);
  const install = async (what, lockfile) => {
    await forgetRequests(ctx);
    const r = await run(INSTALL, { cwd: base });
    assert.equal(r.status, 0, `${what}: ${report(r)}`);
    assert.equal(await read(`${base}/pnpm-lock.yaml`), lockfile, `${what} leaves pnpm-lock.yaml alone`);
    return requests(ctx);
  };

  const first = await install("an install from native pnpm's lockfile", FIRST);
  assert.deepEqual(first.filter((path) => !path.endsWith('.tgz')), [], 'it asks the registry for tarballs only');
  assert.equal(await read(`${base}/node_modules/dep/index.js`), 'module.exports = "dep";\n');
  assert.equal(await read(`${base}/node_modules/aliased/index.js`), 'module.exports = "dep";\n');
  assert.equal(await read(`${base}/node_modules/local/index.js`), 'module.exports = "local";\n');
  assert.equal(await read(`${base}/node_modules/anywhere/index.js`), 'module.exports = "anywhere";\n');
  assert.equal(await read(`${base}/node_modules/only-linux/package.json`), null, 'an optional package for another platform is skipped');

  const program = run([`${base}/node_modules/.bin/scope-cli`], { cwd: '/tmp' });
  const running = await run(['bash', '-c', 'for i in $(seq 200); do [ -s /tmp/base-running ] && exec cat /tmp/base-running; sleep 0.1; done'], { cwd: '/tmp' });
  assert.equal(running.stdout, '2.1.0\n', `scope-cli runs: ${report(running)}`);

  await write(`${base}/package.json`, PROJECT['package.json'].replace('"@scope/cli": "2.1.0"', '"@scope/cli": "2.2.0"'));
  await write(`${base}/pnpm-lock.yaml`, SECOND);
  const second = await install('an update in place while a program from it runs', SECOND);
  assert.deepEqual(second, ['@scope/cli/-/cli-2.2.0.tgz'], 'the update downloads only the package that changed');
  assert.equal(await read(`${base}/node_modules/@scope/cli/version.txt`), '2.2.0\n');
  await write('/tmp/base-stop', '');
  const ended = await program;
  assert.deepEqual([ended.status, ended.stdout], [0, 'started with 2.1.0, ends with 2.2.0\n'], `the program that was running goes on: ${report(ended)}`);

  assert.deepEqual(await install('a repeat install', SECOND), [], 'a repeat install asks the registry for nothing');
  await leaveNothing(ctx, '/opt/base');
  console.log('base-set: a frozen, trusted install from native pnpm\'s lockfile, updated in place under a running program');
}
