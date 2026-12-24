import { leaveNothing, packageSet, report, requests, responder } from './lib/registry.mjs';

const { packages, add } = packageSet();
add('dep', '1.0.0');

const REFUSED = {
  'pnpm self-update': /ERR_PNPM_WASM_SELF_UPDATE_UNSUPPORTED/,
  'pnpm setup': /ERR_PNPM_UNSUPPORTED_RUNTIME/,
  'pnpm add -g rust@stable': /ERR_PNPM_RUST_TOOLCHAIN_UNAVAILABLE/,
  'pnpm add -D crate:just': /require `cargo\.enabled: true`/,
  'pnpm add pypi:requests': /require `python\.enabled: true`/,
};

export default async function (ctx) {
  const { run, write, assert, addUser, serve } = ctx;
  await serve(responder(packages, 'https://registry.npmjs.org/'));
  await addUser({ name: 'bob' });
  const app = '/home/bob/refused';
  await write(`${app}/package.json`, '{"name":"app","version":"1.0.0","private":true}');
  await run(['chown', '-R', 'bob', app], { cwd: '/' });
  const bob = (line) => run(['bash', '-c', line], { cwd: app, user: 'bob', env: { PNPM_CONFIG_FETCH_RETRIES: '0' } });
  const project = async () => (await bob('ls -A; cat package.json; ls -A $PNPM_HOME/bin 2>/dev/null')).stdout;
  const before = await project();
  for (const [line, why] of Object.entries(REFUSED)) {
    const r = await bob(line);
    assert.equal(r.status, 1, `${line} is refused: ${report(r)}`);
    assert.match(r.stderr.replace(/\s+/g, ' '), why, `${line} says why: ${report(r)}`);
    assert.doesNotMatch(r.stderr, /wasm trap|unreachable|panicked/, `${line}: ${report(r)}`);
    assert.equal(await project(), before, `${line} changes nothing`);
  }
  assert.ok((await requests(ctx)).every((path) => !path.endsWith('.tgz')), 'and downloads nothing');
  const works = await bob('pnpm add dep');
  assert.equal(works.status, 0, `the project still works: ${report(works)}`);
  await leaveNothing(ctx, app);
  console.log(`refused: ${Object.keys(REFUSED).join(', ')} fail with their reason and change nothing`);
}
