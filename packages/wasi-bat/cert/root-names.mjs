export default async function (ctx) {
  const { run, assert } = ctx;
  const P = '/bnames';
  const D = `${P}/sub`;
  for (const [path, text] of Object.entries({
    '/bnboth': 'root', '/bnroot': 'root only', '/bnsecret': 'secret', '/bnlocked/in': 'locked', '/tmp/bnboth': 'tmp',
    [`${P}/bnboth`]: 'one', [`${P}/bnhere`]: 'one here', [`${P}/bnsecret`]: 'one open', [`${P}/tmp/bnboth`]: 'one tmp',
    [`${D}/bnboth`]: 'two', [`${D}/bnhere`]: 'two here', [`${D}/bnsecret`]: 'two open', [`${D}/tmp/bnboth`]: 'two tmp',
  })) await ctx.write(path, `${text}\n`);
  const users = [undefined];
  if (ctx.addUser) {
    await ctx.addUser({ name: 'bnuser' });
    users.push('bnuser');
    const setup = await run(['bash', '-c', `chmod 600 /bnsecret && chmod 700 /bnlocked && ln -s ${D} /bnlink && ln -s ${D} /tmp/bnlink`], { cwd: '/' });
    assert.equal(setup.status, 0, setup.stderr);
  }

  const found = (text) => ({ status: 0, stdout: `${text}\n`, why: '' });
  const failed = (path, why) => ({ status: 1, stdout: '', why: `'${path}': ${why}` });
  const absent = (path) => failed(path, 'No such file or directory (os error 44)');
  const wrong = [];
  let rows = 0;
  for (const user of users) {
    const mine = (path, text) => (user ? failed(path, 'Permission denied (os error 2)') : found(text));
    for (const [cwd, own, up] of [[D, 'two', '../../'], [P, 'one', '../'], ['/', null, '']]) {
      const expected = [
        ['bnboth', found(own ?? 'root')],
        ['/bnboth', found('root')],
        ['bnhere', own ? found(`${own} here`) : absent('bnhere')],
        ['/bnhere', absent('/bnhere')],
        ['bnroot', own ? absent('bnroot') : found('root only')],
        ['/bnroot', found('root only')],
        ['tmp/bnboth', found(own ? `${own} tmp` : 'tmp')],
        ['/tmp/bnboth', found('tmp')],
        ['bnsecret', own ? found(`${own} open`) : mine('bnsecret', 'secret')],
        ['/bnsecret', mine('/bnsecret', 'secret')],
        ['/tmp/../bnboth', found('root')],
        ['/tmp/../../bnboth', found('root')],
        [`${D}/../bnboth`, found('one')],
        ['../bnboth', found(cwd === D ? 'one' : 'root')],
        [`${up}bnroot`, found('root only')],
      ];
      if (ctx.addUser) {
        expected.push(
          ['/tmp/bnlink/../bnboth', found('one')],
          ['/bnlink/../bnboth', found('one')],
          ['/bnroot/../bnboth', failed('/bnroot/../bnboth', 'Not a directory (os error 54)')],
          ['/bnnone/../bnboth', absent('/bnnone/../bnboth')],
          ['/bnlocked/in', mine('/bnlocked/in', 'locked')],
          ['/bnlocked/../bnboth', mine('/bnlocked/../bnboth', 'root')],
          [`${up}bnlocked/../bnboth`, mine(`${up}bnlocked/../bnboth`, 'root')],
        );
      }
      for (const [path, want] of expected) {
        const r = await run(['bat', path], { cwd, ...(user && { user }) });
        const why = r.stderr.replace(/\x1b\[[0-9;]*m/g, '').trim().replace(/^\[bat error\]: /, '');
        rows++;
        if (r.status !== want.status || r.stdout !== want.stdout || why !== want.why) {
          wrong.push(`${user ?? 'root'} in ${cwd}: bat ${path}: got ${JSON.stringify({ status: r.status, stdout: r.stdout, why })}, want ${JSON.stringify(want)}`);
        }
      }
    }
  }
  assert.equal(wrong.length, 0, `${wrong.length} of ${rows} rows wrong\n${wrong.join('\n')}`);
  console.log(`root-names: ${rows} rows, ${users.map((u) => u ?? 'root').join(' and ')}: /name is the root's and name the working directory's, tmp/name too, and .. leaves a folder as on a POSIX system`);
}
