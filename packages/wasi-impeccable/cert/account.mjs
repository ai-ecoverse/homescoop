export default async function ({ run, write, assert }) {
  const H = '/home/impaccount';
  await write(`${H.slice(1)}/.keep`, '');
  const show = (label, r) => `${label} → rc=${r.status}\n--- stdout\n${r.stdout.slice(0, 600)}\n--- stderr\n${r.stderr.slice(0, 600)}`;

  const cases = [
    ['login'],
    ['login', '--auth-only'],
    ['login', '--auth-only', '--no-browser'],
    ['logout'],
    ['whoami'],
    ['design-refresh'],
    ['design-file-refresh'],
    ['design-file-refresh', '--key', 'k'],
    ['agent-lines-refresh'],
    ['agent-lines-refresh', '--personal'],
    ['pro-refresh'],
    ['journeys'],
    ['journeys', 'sign up and save a draft', '--url', 'http://localhost:5173/', '--json'],
    ['journeys', 'workflows', '--json'],
    ['sign-in-offer-refresh'],
    ['pro'],
    ['plan-refresh'],
    ['try', '--local'],
    ['--local', 'whoami'],
    ['--staging', 'login'],
  ];
  for (const args of cases) {
    const [verb] = args;
    const label = args.join(' ');
    const r = await run(['impeccable', ...args], { cwd: H, env: { HOME: H } });
    assert.equal(r.status, 1, show(label, r));
    assert.equal(r.stderr, `impeccable ${verb}: needs Impeccable account sign-in; not available in this build yet\n`, show(label, r));
    assert.ok(!/Unknown command|panicked|wasm trap|unreachable/.test(r.stderr), show(label, r));
    assert.equal(r.stdout, '', show(label, r));
  }

  const uploads = await run(['impeccable', 'uploads'], { cwd: H, env: { HOME: H } });
  assert.equal(uploads.status, 1, show('uploads', uploads));
  assert.equal(uploads.stderr, 'Unknown command: "uploads"\n\nTo see a list of supported commands, run:\n  impeccable --help\n', show('uploads', uploads));
  assert.equal(uploads.stdout, '', show('uploads', uploads));

  const loop = await run(['impeccable', 'loop', 'install', '--no-open'], { cwd: H, env: { HOME: H } });
  assert.equal(loop.status, 1, show('loop install', loop));
  assert.match(loop.stderr, /^Impeccable Loop is only available on macOS\.$/m, show('loop install', loop));
  assert.ok(!/Unknown command|panicked|wasm trap/.test(loop.stderr), show('loop install', loop));
  const ls = await run(['ls', '-A', H], { cwd: H });
  assert.equal(ls.status, 0, show('ls', ls));
  assert.deepEqual(ls.stdout.split('\n').filter(Boolean), ['.keep'], show('ls after the account verbs and loop install', ls));

  const choices = 'skiplayouts,skipdirections';
  const how = await run(['impeccable', 'context'], { cwd: H, env: { HOME: H, CI: '1', IMPECCABLE_NO_STALENESS_CHECK: '1', IMPECCABLE_CONTEXT_HOW_WE_BUILD: choices } });
  assert.equal(how.status, 0, show(`context, IMPECCABLE_CONTEXT_HOW_WE_BUILD=${choices}`, how));
  assert.match(how.stdout, /^RESOLVED_CONTEXT:/m, show(`context, IMPECCABLE_CONTEXT_HOW_WE_BUILD=${choices}`, how));
  assert.doesNotMatch(how.stdout, /HOW_WE_BUILD|TASTE_APPLY/, show(`context, IMPECCABLE_CONTEXT_HOW_WE_BUILD=${choices}`, how));

  for (const plan of ['pro', 'team']) {
    const label = `context, IMPECCABLE_CONTEXT_PLAN=${plan}`;
    const r = await run(['impeccable', 'context'], { cwd: H, env: { HOME: H, CI: '1', IMPECCABLE_NO_STALENESS_CHECK: '1', IMPECCABLE_CONTEXT_PLAN: plan, IMPECCABLE_CONTEXT_FOUNDATIONS_CONNECT: 'https://app.impeccable.style/app/-/connect' } });
    assert.equal(r.status, 0, show(label, r));
    assert.match(r.stdout, /^RESOLVED_CONTEXT:/m, show(label, r));
    assert.doesNotMatch(r.stdout, /^(PLAN|FOUNDATIONS_CONNECT|LOOP_ROUND):/m, show(label, r));
  }

  const usage = await run(['impeccable', 'loop'], { cwd: H, env: { HOME: H } });
  assert.equal(usage.status, 1, show('loop', usage));
  assert.match(usage.stderr, /^Usage: impeccable loop install/m, show('loop', usage));
}
