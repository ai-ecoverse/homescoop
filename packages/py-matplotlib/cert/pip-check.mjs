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
  assert.equal(r.status, 0, `pip check is clean with matplotlib's whole set installed (homescoop#2605): rc=${r.status} ${r.stdout}${r.stderr}`);
  assert.match(r.stdout, /^No broken requirements found\.$/m, r.stdout);
  console.log(`pip check: no broken requirements with matplotlib and its ${list.stdout.trim().split('\n').length - 1} neighbours installed (homescoop#2605)`);
}
