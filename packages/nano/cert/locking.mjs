export default async function (ctx) {
  const { run, pty, assert, addUser } = ctx;
  await addUser({ name: 'ed' });
  for (const user of ['ed', 'root']) {
    const home = user === 'root' ? '/root' : '/home/ed';
    const as = { cwd: home, user };
    const lockfile = `${home}/.f.txt.swp`;
    const w = await run(['bash', '-c', `printf "a\\nb\\n" > ${home}/f.txt`], { cwd: '/tmp', user });
    assert.equal(w.status, 0, `${user}: setup: ${w.stderr}`);
    const session = pty(['nano', '-G', 'f.txt'], {
      ...as,
      steps: [{ expect: 'f\\.txt' }, { sleepMs: 6000, write: '\x18' }],
    });
    await new Promise((r) => setTimeout(r, 1500));
    const lock = await run(['bash', '-c', `test -f ${lockfile} && echo present; od -An -c -j 28 -N ${user.length} ${lockfile} | tr -d " \\n"; echo`], as);
    const second = await pty(['nano', '-G', 'f.txt'], {
      ...as,
      steps: [{ expect: `being edited by ${user} \\(with nano 9\\.4, PID` }, { write: 'n' }, { sleepMs: 500, write: '\x18' }],
    });
    const r = await session;
    assert.equal(r.status, 0, `${user}: nano -G: status=${r.status} failed=${JSON.stringify(r.failedStep)}`);
    assert.doesNotMatch(r.out ?? '', /Couldn't determine my identity/, `${user}: nano -G finds the user in /etc/passwd (homescoop#866; 8.7.1-5: "Couldn't determine my identity for lock file")`);
    assert.equal(lock.stdout, `present\n${user}\n`, `${user}: while nano -G is open, .f.txt.swp exists and names the user at nano's user-name offset (28): ${lock.stdout}${lock.stderr}`);
    assert.equal(second.status, 0, `a second nano -G f.txt warns that ${user} is editing it (homescoop#1451): status=${second.status} failed=${JSON.stringify(second.failedStep)}`);
    const gone = await run(['test', '-e', lockfile], as);
    assert.notEqual(gone.status, 0, `${user}: the lock file is removed when nano exits`);
    const insert = await pty(['nano', 'g.txt'], {
      ...as,
      steps: [
        { expect: '\\[ New File \\]' },
        { write: '\x12' },
        { expect: 'File to insert' },
        { write: `~${user}/f.txt\r` },
        { expect: '\\[ Read 2 lines \\]' },
        { write: '\x0f' },
        { expect: 'Write to File: g\\.txt' },
        { write: '\r' },
        { expect: '\\[ Wrote 2 lines \\]' },
        { write: '\x18' },
      ],
    });
    assert.equal(insert.status, 0, `^R ~${user}/f.txt expands ~${user} through getpwent (homescoop#1451): status=${insert.status} failed=${JSON.stringify(insert.failedStep)}`);
    const g = await run(['base64', '-w0', `${home}/g.txt`], as);
    assert.equal(g.status, 0, `${user}: read g.txt: ${g.stderr}`);
    assert.equal(Buffer.from(g.stdout, 'base64').toString('latin1'), 'a\nb\n', `${user}: g.txt holds f.txt, inserted through ~${user}/`);
  }
  console.log('locking: nano -G writes .f.txt.swp naming the user, a second nano -G warns who is editing it, the lock goes on ^X, and ^R ~user/f.txt inserts it, as ed and as root');
}
