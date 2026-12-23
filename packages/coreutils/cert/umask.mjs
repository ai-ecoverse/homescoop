const ROWS = [
  { why: 'chmod +rx leaves out what the umask takes', sh: 'umask 077; : > a; chmod 600 a; chmod +rx a; stat -c %a a', out: '700\n' },
  { why: 'chmod =x, the same', sh: 'umask 027; : > b; chmod =x b; stat -c %a b', out: '110\n' },
  { why: 'mkdir -m =rx, the same', sh: 'umask 077; mkdir -m =rx c; stat -c %a c', out: '500\n' },
  { why: 'chmod a+rx gives it to everyone', sh: 'umask 077; : > d; chmod 600 d; chmod a+rx d; stat -c %a d', out: '755\n' },
];

export default async function (ctx) {
  const { run, assert } = ctx;
  const made = await run(['mkdir', '-p', '/tmp/cu-umask']);
  assert.equal(made.status, 0, made.stderr);
  for (const { why, sh, out } of ROWS) {
    const r = await run(['bash', '-c', sh], { cwd: '/tmp/cu-umask' });
    assert.deepEqual([r.stdout, r.stderr], [out, ''], why);
  }
  console.log(`umask: ${ROWS.map((r) => r.why).join('; ')}`);
}
