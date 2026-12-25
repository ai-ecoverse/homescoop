import { REGISTRY, leaveNothing, packageSet, report, responder } from './lib/registry.mjs';

const { packages, add } = packageSet();
add('dep', '1.0.0', { bin: { dep: 'cli.sh' } }, { 'cli.sh': '#!/bin/sh\necho dep\n', 'a/b/c.js': '1;\n' });

export default async function (ctx) {
  const { run, write, assert, addUser, serve } = ctx;
  await serve(responder(packages));
  await addUser({ name: 'bob' });
  const app = '/home/bob/clean';
  await write(`${app}/package.json`, '{"name":"app","version":"1.0.0","dependencies":{"dep":"1.0.0"}}');
  await run(['chown', '-R', 'bob', app], { cwd: '/' });
  const sh = (line) => run(['bash', '-c', line], { cwd: app, user: 'bob' });
  for (const command of ['clean', 'purge']) {
    let r = await sh(`pnpm install --registry ${REGISTRY}`);
    assert.equal(r.status, 0, `pnpm install before pnpm ${command}: ${report(r)}`);
    r = await sh(`pnpm ${command}`);
    assert.equal(r.status, 0, `pnpm ${command}: ${report(r)}`);
    r = await sh('shopt -s nullglob dotglob; echo node_modules/*');
    assert.equal(r.stdout.trim(), '', `pnpm ${command} leaves nothing in node_modules`);
    r = await sh('cat package.json');
    assert.match(r.stdout, /"dep":"1\.0\.0"/, `pnpm ${command} keeps package.json`);
  }
  await leaveNothing(ctx, app);
  console.log('clean: pnpm clean and pnpm purge empty an installed node_modules');
}
