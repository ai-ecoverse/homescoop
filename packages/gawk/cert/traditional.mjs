export default async function (ctx) {
  const { run, assert } = ctx;
  const split = async (...args) => {
    const r = await run(['gawk', ...args, '{ print NF, $2 }'], { cwd: '/home', stdin: 'abc\n' });
    assert.equal(r.status, 0, `gawk ${args.join(' ')}: rc=${r.status} ${r.stderr}`);
    return r.stdout;
  };
  const plain = await split('-v', 'FS=');
  assert.equal(plain, '3 b\n', 'an empty FS splits a record into its characters');
  const traditional = await split('--traditional', '-v', 'FS=');
  assert.equal(traditional, '3 b\n', `an empty FS with --traditional: '${JSON.stringify(traditional).slice(1, -1)}'`);
}
