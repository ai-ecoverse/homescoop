export default async function (ctx) {
  const { run, assert } = ctx;
  const env = { PIP_DISABLE_PIP_VERSION_CHECK: '1' };
  const list = await run(['python3', '-m', 'pip', 'list', '--format=freeze'], { cwd: '/tmp', env });
  assert.equal(list.status, 0, `pip list: rc=${list.status} ${list.stderr}`);
  const upstream = ctx.installed[0].homescoop.upstream;
  assert.ok(list.stdout.toLowerCase().split('\n').includes(`cryptography==${upstream}`), `pip sees cryptography ${upstream}: ${list.stdout}`);
  const r = await run(['python3', '-m', 'pip', 'check'], { cwd: '/tmp', env });
  assert.equal(r.status, 0, `pip check is clean with py-cryptography installed (homescoop#2605): rc=${r.status} ${r.stdout}${r.stderr}`);
  assert.match(r.stdout, /^No broken requirements found\.$/m, r.stdout);
  console.log('pip check: no broken requirements with py-cryptography installed (homescoop#2605)');
}
