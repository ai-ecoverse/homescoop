const plain = (s) =>
  s
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
    .replace(/\x1b[=>]/g, '')
    .replace(/ \x08/g, '')
    .replace(/\r/g, '');

export default async function (ctx) {
  const { run, pty, assert } = ctx;
  const cwd = '/home/metachars';
  const mk = await run(['mkdir', '-p', cwd], { cwd: '/home' });
  assert.equal(mk.status, 0, `mkdir stderr=${mk.stderr}`);
  const sh = (script) => run(['bash', '--norc', '-c', script], { cwd, stdin: '' });
  const ok = async (script) => {
    const r = await sh(script);
    assert.equal(r.status, 0, `${script}: rc ${r.status} ${r.stdout}${r.stderr}`);
    return r;
  };
  const listing = async () => (await ok('ls -A')).stdout.split('\n').filter(Boolean).sort();
  const name = 'q;touch PWNED';
  await ok(`printf 'alpha\\nbeta\\n' > a.txt && printf 'semi\\ncolon\\n' > '${name}'`);

  for (const key of ['|', 'v', ':e']) {
    const refused = await pty(['less', '-X', 'a.txt'], {
      cwd,
      cols: 40,
      rows: 10,
      steps: [{ expect: 'a\\.txt' }, { write: key }, { expect: 'Command not available' }, { write: '\r' }, { write: 'q' }],
    });
    const seen = `${key} status=${refused.status} failed=${JSON.stringify(refused.failedStep)} out=${JSON.stringify(refused.out)}`;
    assert.equal(refused.status, 0, seen);
    assert.equal(refused.failedStep, undefined, seen);
    assert.doesNotMatch(plain(refused.out), /mark:|Examine:/, seen);
  }

  const lessopen = { LESSOPEN: '|cat %s', LESSCLOSE: 'echo closed %s %s >> close.log' };
  const shown = await pty(['less', '-X', name], {
    cwd,
    cols: 40,
    rows: 10,
    env: lessopen,
    steps: [{ expect: 'colon' }, { expect: 'PWNED \\(END\\)' }, { write: 'q' }],
  });
  assert.equal(shown.status, 0, `${name} status=${shown.status} failed=${JSON.stringify(shown.failedStep)} out=${JSON.stringify(shown.out)}`);
  assert.equal(shown.failedStep, undefined, `${name} failed=${JSON.stringify(shown.failedStep)}`);
  assert.ok(plain(shown.out).includes('semi\ncolon\n'), `${name} out=${JSON.stringify(shown.out)}`);
  assert.equal((await ok('cat close.log')).stdout, `closed ${name} -\n`, 'LESSOPEN and LESSCLOSE ran on the quoted name');
  assert.deepEqual(await listing(), ['a.txt', 'close.log', name], 'after the pty run: a.txt, close.log and the file, and no PWNED');

  const filter = await ok(`LESSOPEN='|cat %s' LESSCLOSE='echo closed %s %s >> close.log' less '${name}'; cat close.log`);
  assert.equal(filter.stdout, `semi\ncolon\nclosed ${name} -\nclosed ${name} -\n`, `filter out=${JSON.stringify(filter.stdout)} err=${filter.stderr}`);
  assert.deepEqual(await listing(), ['a.txt', 'close.log', name], 'after the filter run: a.txt, close.log and the file, and no PWNED');

  const unquoted = await ok(`LESSMETACHARS=x LESSOPEN='|cat %s' less '${name}'`);
  assert.equal(unquoted.stdout, 'semi\ncolon\n', `LESSMETACHARS=x out=${JSON.stringify(unquoted.stdout)} err=${unquoted.stderr}`);
  assert.deepEqual(await listing(), ['PWNED', 'a.txt', 'close.log', name], 'with LESSMETACHARS=x less leaves the ; unquoted and the shell runs touch PWNED');
  console.log("metachars: |, v and :e give 'Command not available' on a pty; LESSOPEN '|cat %s' and LESSCLOSE get 'q;touch PWNED' quoted, on a pty and as a filter, and no PWNED is made, while LESSMETACHARS=x (no quoting) does make it (homescoop#1592)");
}
