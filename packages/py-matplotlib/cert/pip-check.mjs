export default async function (ctx) {
  const { run, assert } = ctx;
  const env = { PIP_DISABLE_PIP_VERSION_CHECK: '1' };
  const list = await run(['python3', '-m', 'pip', 'list', '--format=freeze'], { cwd: '/tmp', env });
  assert.equal(list.status, 0, `pip list: rc=${list.status} ${list.stderr}`);
  for (const name of ['matplotlib', 'pillow']) assert.match(list.stdout, new RegExp(`^${name}==\\d`, 'm'), `pip sees ${name}: ${list.stdout}`);
  const r = await run(['python3', '-m', 'pip', 'check'], { cwd: '/tmp', env });
  const lines = r.stdout.trim().split('\n').filter(Boolean);
  const ours = lines.filter((l) => /^(?:matplotlib|pillow) /i.test(l));
  assert.deepEqual(ours, [], `pip check has no complaint about matplotlib or pillow (homescoop#2605): ${ours.join('; ')}`);
  const rest = lines.filter((l) => !/ is not supported on this platform$/.test(l) && l !== 'No broken requirements found.');
  assert.deepEqual(rest, [], `pip check finds no broken requirement: ${rest.join('; ')}\n${r.stderr}`);
  console.log(`pip check: nothing about matplotlib or pillow, no broken requirements; still tagged wasix_wasm32 (homescoop#2605): ${lines.filter((l) => / is not supported /.test(l)).map((l) => l.split(' ')[0]).join(', ') || 'none'}`);
}
