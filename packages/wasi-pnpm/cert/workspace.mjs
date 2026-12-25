export default async function (ctx) {
  const { run, write, read, assert, addUser } = ctx;
  const out = (r) => `rc=${r.status}\n--- stdout\n${r.stdout.slice(-1500)}\n--- stderr\n${r.stderr.slice(-2500)}`;
  await addUser({ name: 'bob' });
  const mono = '/home/bob/mono';
  const json = (v) => JSON.stringify(v, null, 2);
  await write(`${mono}/pnpm-workspace.yaml`, "packages:\n  - 'packages/*'\n");
  await write(`${mono}/package.json`, json({ name: 'mono', version: '1.0.0', private: true }));
  await write(`${mono}/packages/a/package.json`, json({ name: 'a', version: '1.0.0', main: 'index.js', scripts: { hello: 'echo hello-from-a' } }));
  await write(`${mono}/packages/a/index.js`, 'module.exports = "workspace a";\n');
  await write(`${mono}/packages/b/package.json`, json({ name: 'b', version: '1.0.0', private: true, scripts: { hello: 'echo hello-from-b', show: 'cat node_modules/a/index.js || cat ../../node_modules/a/index.js' }, dependencies: { a: 'workspace:*', local: 'file:../../local' } }));
  await write(`${mono}/local/package.json`, json({ name: 'local', version: '1.0.0', main: 'index.js' }));
  await write(`${mono}/local/index.js`, 'module.exports = "local";\n');
  await run(['chown', '-R', 'bob', mono], { cwd: '/' });
  const sh = (s, cwd = mono) => run(['bash', '-c', s], { cwd, user: 'bob' });
  const where = async (name) => (await sh(`for d in packages/b/node_modules node_modules; do [ -e $d/${name}/index.js ] && { echo $d/${name}; break; }; done`)).stdout.trim();

  let r = await sh('pnpm install --offline');
  assert.equal(r.status, 0, `#1187 pnpm install --offline in a workspace, as bob: ${out(r)}`);
  const lock = (await read(`${mono}/pnpm-lock.yaml`)) ?? '';
  assert.match(lock, /packages\/b:[\s\S]*?a:[\s\S]*?version: link:\.\.\/a/, `the lockfile links b's a to ../a: ${lock.slice(0, 1500)}`);
  assert.match(lock, /local:[\s\S]*?specifier: file:\.\.\/\.\.\/local/, `the lockfile has b's file: dependency: ${lock.slice(0, 1500)}`);
  const a = await where('a');
  assert.ok(a, `b's workspace:* dependency a is reachable from packages/b: ${out(await sh('ls -la node_modules packages/b/node_modules'))}`);
  r = await sh(`cat ${a}/index.js`);
  assert.equal(r.stdout, 'module.exports = "workspace a";\n', `${a} is packages/a: ${out(r)}`);
  r = await sh(`readlink ${a}`);
  console.log(`workspace: ${a} -> ${r.stdout.trim() || '(not a symlink)'}`);
  const local = await where('local');
  assert.ok(local, 'the file: dependency is installed');
  r = await sh(`cat ${local}/index.js`);
  assert.equal(r.stdout, 'module.exports = "local";\n', `${local} has local's files: ${out(r)}`);

  r = await sh('pnpm -r run hello');
  assert.equal(r.status, 0, `#1187 pnpm -r run hello: ${out(r)}`);
  assert.match(r.stdout, /hello-from-a/, `pnpm -r run runs a's script: ${out(r)}`);
  assert.match(r.stdout, /hello-from-b/, `pnpm -r run runs b's script: ${out(r)}`);
  r = await sh('npm run hello', `${mono}/packages/b`);
  assert.equal(r.status, 0, `npm run in a member: ${out(r)}`);
  assert.match(r.stdout, /^hello-from-b$/m, out(r));
  r = await sh('npm run show', `${mono}/packages/b`);
  assert.equal(r.status, 0, `a member's script reads its workspace dependency: ${out(r)}`);
  assert.match(r.stdout, /workspace a/, out(r));

  r = await sh('pnpm remove local', `${mono}/packages/b`);
  assert.equal(r.status, 0, `#1187 pnpm remove in a member: ${out(r)}`);
  const b = JSON.parse((await read(`${mono}/packages/b/package.json`)) ?? '{}');
  assert.equal(b.dependencies?.local, undefined, `pnpm remove drops local from b's package.json: ${JSON.stringify(b)}`);
  assert.equal(b.dependencies?.a, 'workspace:*', 'and keeps a');
  assert.equal(await where('local'), '', 'pnpm remove deletes the file: dependency from node_modules');
  assert.ok(await where('a'), 'a is still linked');
  r = await sh('pnpm install --offline');
  assert.equal(r.status, 0, `the workspace installs again after the remove: ${out(r)}`);

  await write(`${mono}/packages/c/package.json`, json({ name: 'a', version: '1.0.0' }));
  await run(['chown', '-R', 'bob', mono], { cwd: '/' });
  r = await sh('rm -rf pnpm-lock.yaml node_modules packages/*/node_modules; pnpm install --offline');
  assert.equal(r.status, 1, `two workspace projects with the same name and version: ${out(r)}`);
  assert.match(r.stdout + r.stderr, /ERR_PNPM_AMBIGUOUS_WORKSPACE_PACKAGE/, `pnpm says so: ${out(r)}`);
  console.log('workspace: workspace:* and file: dependencies, pnpm -r run, npm run in a member and pnpm remove, as bob, offline');
}
