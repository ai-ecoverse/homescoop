export default async function (ctx) {
  const { run, assert } = ctx;
  await ctx.write('/lockdir/in.txt', 'marker locked\n');
  await ctx.write('/lockbeside.txt', 'marker beside\n');
  await ctx.write('/lockwalk/sub/here.txt', 'marker here\n');
  await ctx.addUser({ name: 'lockwalker' });
  const setup = await run(['bash', '-c', 'chmod 700 /lockdir'], { cwd: '/' });
  assert.equal(setup.status, 0, setup.stderr);

  const beside = { status: 0, stdout: 'marker beside\n', stderr: '' };
  const denied = (path) => ({ status: 2, stdout: '', stderr: `rg: ${path}: IO error for operation on ${path}: Permission denied (os error 2)\n` });
  let checked = 0;
  for (const user of [undefined, 'lockwalker']) {
    for (const [cwd, up] of [['/lockwalk/sub', '../../'], ['/lockwalk', '../'], ['/', '']]) {
      for (const root of ['/', up]) {
        const out = `${root}lockdir/../lockbeside.txt`;
        const inside = `${root}lockdir/in.txt`;
        for (const [path, want] of [
          [`${root}lockbeside.txt`, beside],
          [inside, user ? denied(inside) : { ...beside, stdout: 'marker locked\n' }],
          [out, user ? denied(out) : beside],
        ]) {
          const r = await run(['rg', 'marker', path], { cwd, ...(user && { user }) });
          checked++;
          assert.deepEqual({ status: r.status, stdout: r.stdout, stderr: r.stderr }, want, `${user ?? 'root'} in ${cwd}: rg marker ${path}`);
        }
      }
    }
  }
  console.log(`locked-parent: ${checked} rows checked: a root 0700 folder is closed to a user, also as the folder .. leaves`);
}
