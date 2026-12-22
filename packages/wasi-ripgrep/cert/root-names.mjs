export default async function (ctx) {
  const { run, assert } = ctx;
  const P = '/rgnames';
  const D = `${P}/sub`;
  const put = (path, text) => ctx.write(path, `${text}\n`);
  await put('/rgboth.txt', 'marker root');
  await put('/rgroot.txt', 'marker root only');
  await put('/rgsecret.txt', 'marker secret');
  await put('/tmp/rgt.txt', 'marker root tmp');
  await put('/.ignore', 'rgtop.txt');
  await put(`${P}/.ignore`, 'rgparent.txt');
  for (const [dir, text] of [[P, 'marker one'], [D, 'marker two']]) {
    await put(`${dir}/rghere.txt`, `${text} here`);
    await put(`${dir}/rgboth.txt`, text);
    await put(`${dir}/rgsecret.txt`, `${text} open`);
    await put(`${dir}/tmp/rgt.txt`, `${text} tmp`);
  }
  await put(`${D}/rgtop.txt`, 'marker ignored by /.ignore');
  await put(`${D}/rgparent.txt`, 'marker ignored by the parent');

  const users = [undefined];
  if (ctx.addUser) {
    await ctx.addUser({ name: 'rgname' });
    users.push('rgname');
    const setup = await run(['bash', '-c', `chmod 600 /rgsecret.txt && ln -s ${D} /rglink && ln -s ${D} /tmp/rglink`], { cwd: '/' });
    assert.equal(setup.status, 0, setup.stderr);
  }

  const found = (text) => ({ status: 0, stdout: text, stderr: '' });
  const failed = (path, why) => ({ status: 2, stdout: '', stderr: `rg: ${path}: IO error for operation on ${path}: ${why}\n` });
  const absent = (path) => failed(path, 'No such file or directory (os error 44)');
  const denied = (path) => ({ status: 2, stdout: '', stderr: `rg: ${path}: Permission denied (os error 2)\n` });
  const wrong = [];
  let rows = 0;
  for (const user of users) {
    for (const [cwd, text] of [[D, 'marker two'], [P, 'marker one'], ['/', null]]) {
      const secret = user ? denied : () => found('marker secret\n');
      const expected = [
        ['tmp/rgt.txt', found(`${text ?? 'marker root'} tmp\n`)],
        ['/tmp/rgt.txt', found('marker root tmp\n')],
        ['rgboth.txt', found(`${text ?? 'marker root'}\n`)],
        ['/rgboth.txt', found('marker root\n')],
        ['rghere.txt', text ? found(`${text} here\n`) : absent('rghere.txt')],
        ['/rghere.txt', absent('/rghere.txt')],
        ['rgroot.txt', text ? absent('rgroot.txt') : found('marker root only\n')],
        ['/rgroot.txt', found('marker root only\n')],
        ['rgsecret.txt', text ? found(`${text} open\n`) : secret('rgsecret.txt')],
        ['/rgsecret.txt', secret('/rgsecret.txt')],
        ['/tmp/../rgboth.txt', found('marker root\n')],
        ['/tmp/../../rgboth.txt', found('marker root\n')],
        [`${D}/../rgboth.txt`, found('marker one\n')],
        ['../rgboth.txt', found(cwd === D ? 'marker one\n' : 'marker root\n')],
        ...(ctx.addUser
          ? [
              ['/tmp/rglink/../rgboth.txt', found('marker one\n')],
              ['/rglink/../rgboth.txt', found('marker one\n')],
              ['/rgroot.txt/../rgboth.txt', failed('/rgroot.txt/../rgboth.txt', 'Not a directory (os error 54)')],
              ['/rgnone/../rgboth.txt', absent('/rgnone/../rgboth.txt')],
            ]
          : []),
      ].map(([path, want]) => [['rg', 'marker', path], want]);
      const listing = (names) => found(names.map((n) => `${n}\n`).join(''));
      if (text) {
        const names = ['rgboth.txt', 'rghere.txt', 'rgsecret.txt', ...(cwd === P ? ['sub/rgboth.txt', 'sub/rghere.txt', 'sub/rgsecret.txt', 'sub/tmp/rgt.txt'] : []), 'tmp/rgt.txt'];
        expected.push([['rg', '--files', '--sort=path'], listing(names)]);
      }
      if (cwd === D) {
        expected.push([
          ['rg', '--no-heading', '--sort=path', 'marker'],
          found('rgboth.txt:marker two\nrghere.txt:marker two here\nrgsecret.txt:marker two open\ntmp/rgt.txt:marker two tmp\n'),
        ]);
      }
      expected.push([['rg', '--files', '--sort=path', '--max-depth=1', '-g', 'rg*', '/'], listing(['/rgboth.txt', '/rgroot.txt', '/rgsecret.txt'])]);
      for (const [argv, want] of expected) {
        const r = await run(argv, { cwd, ...(user && { user }) });
        const got = { status: r.status, stdout: r.stdout, stderr: r.stderr };
        rows++;
        if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push(`${user ?? 'root'} in ${cwd}: ${argv.join(' ')}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
      }
    }
  }
  assert.equal(wrong.length, 0, `${wrong.length} of ${rows} rows wrong\n${wrong.join('\n')}`);
  console.log(`root-names: ${rows} rows, ${users.map((u) => u ?? 'root').join(' and ')}: /name is the root's and name the working directory's, tmp/name too, .. leaves a folder as on a POSIX system, and .ignore of the parent and of / apply`);
}
