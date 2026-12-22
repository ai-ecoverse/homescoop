const USER = 'fcall';

export default async function (ctx) {
  const { run, assert, addUser } = ctx;
  await addUser({ name: USER });
  for (const as of [{ cwd: '/root' }, { cwd: `/home/${USER}`, user: USER }]) {
    for (const [arg, status] of [['5', 5], ['0', 0], ['x', 99]]) {
      const r = await run(['fcall-pic', arg], { ...as, env: { FCALL: 'from  the env' } });
      const what = `${as.user ?? 'root'}: fcall-pic ${arg}`;
      assert.equal(r.stdout, `args  1 [${arg.padEnd(16)}]\nenv [from  the env   ]\nerf   .84270   .15730\ntime T T\n`, `${what}: rc=${r.status} stderr=${r.stderr}`);
      assert.equal(r.stderr, '', what);
      assert.equal(r.status, status, `${what}: CALL EXIT`);
    }
    console.log(`fcall as ${as.user ?? 'root'}: GETARG, IARGC, GETENV, ERF, ERFC, ETIME, DTIME; CALL EXIT gives 5, 0 and 99`);
  }
}
