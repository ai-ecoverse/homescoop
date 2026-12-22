const KNOWN_BEFORE_1_195_3 = 'slicc-kernel before 1.195.3 lets a user leave a folder it may not search through .. (slicc-kernel#1975)';

const before = (version, limit) => {
  const [a, b] = [version, limit].map((v) => v.split('.').map(Number));
  const at = a.findIndex((n, i) => n !== b[i]);
  return at >= 0 && a[at] < b[at];
};

export default async function (ctx) {
  const { run, assert } = ctx;
  await ctx.write('/lockdir/in.txt', 'marker locked\n');
  await ctx.write('/lockbeside.txt', 'marker beside\n');
  await ctx.write('/lockwalk/sub/here.txt', 'marker here\n');
  await ctx.addUser({ name: 'lockwalker' });
  const setup = await run(['bash', '-c', 'chmod 700 /lockdir && cat /proc/version'], { cwd: '/' });
  assert.equal(setup.status, 0, setup.stderr);
  const version = /slicc-kernel (\d+\.\d+\.\d+)/.exec(setup.stdout)?.[1];
  assert.ok(version, `no kernel version in ${setup.stdout}`);
  const known = before(version, '1.195.3');

  const beside = { status: 0, stdout: 'marker beside\n', stderr: '' };
  const denied = (path) => ({ status: 2, stdout: '', stderr: `rg: ${path}: IO error for operation on ${path}: Permission denied (os error 2)\n` });
  let checked = 0;
  let recorded = 0;
  for (const user of [undefined, 'lockwalker']) {
    for (const [cwd, up] of [['/lockwalk/sub', '../../'], ['/lockwalk', '../'], ['/', '']]) {
      for (const root of ['/', up]) {
        const out = `${root}lockdir/../lockbeside.txt`;
        const inside = `${root}lockdir/in.txt`;
        for (const [path, want] of [
          [`${root}lockbeside.txt`, beside],
          [inside, user ? denied(inside) : { ...beside, stdout: 'marker locked\n' }],
          [out, user && !known ? denied(out) : beside],
        ]) {
          const r = await run(['rg', 'marker', path], { cwd, ...(user && { user }) });
          const isKnown = known && user && path === out;
          if (isKnown) recorded++;
          else checked++;
          assert.deepEqual({ status: r.status, stdout: r.stdout, stderr: r.stderr }, want, `${user ?? 'root'} in ${cwd}: rg marker ${path}${isKnown ? ` (known result, not a permission check: ${KNOWN_BEFORE_1_195_3})` : ''}`);
        }
      }
    }
  }
  console.log(`locked-parent: ${checked} rows checked on slicc-kernel ${version}: a root 0700 folder is closed to a user${known ? '' : ', also as the folder .. leaves'}`);
  if (recorded) console.log(`locked-parent: ${recorded} rows recorded as a known result and not checked: ${KNOWN_BEFORE_1_195_3}`);
}
