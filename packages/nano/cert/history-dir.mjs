export default async function (ctx) {
  const { run, pty, assert, addUser } = ctx;
  await addUser({ name: 'cone' });
  for (const user of ['root', 'cone']) {
    const home = user === 'root' ? '/root' : '/home/cone';
    const as = { cwd: home, user, env: { HOME: home } };
    const setup = await run(['bash', '-c', 'rm -rf .local; printf "one\\ntwo\\n" > f.txt'], as);
    assert.equal(setup.status, 0, `${user}: setup: ${setup.stderr}`);
    const search = await pty(['nano', '--historylog', '--positionlog', 'f.txt'], {
      ...as,
      steps: [
        { expect: '\\[ Read 2 lines \\]' },
        { write: '\x17' },
        { expect: 'Search' },
        { write: 'two\r' },
        { sleepMs: 300, write: '\x18' },
      ],
    });
    assert.equal(search.status, 0, `${user}: nano status=${search.status} failed=${JSON.stringify(search.failedStep)}`);
    const modes = await run(['stat', '-c', '%a %U %n', '.local', '.local/share', '.local/share/nano', '.local/share/nano/search_history', '.local/share/nano/filepos_history'], as);
    assert.equal(
      modes.stdout,
      `700 ${user} .local\n700 ${user} .local/share\n700 ${user} .local/share/nano\n600 ${user} .local/share/nano/search_history\n600 ${user} .local/share/nano/filepos_history\n`,
      `${user}: what nano makes for its history is only for the user`,
    );
    const again = await pty(['nano', '--historylog', '--positionlog', 'f.txt'], {
      ...as,
      steps: [{ expect: '\\[ Read 2 lines \\]' }, { write: '\x17' }, { expect: 'Search' }, { sleepMs: 200, write: '\x10' }, { expect: 'two' }, { write: '\x03' }, { sleepMs: 200, write: '\x18' }],
    });
    assert.equal(again.status, 0, `${user}: the next nano remembers the search: status=${again.status} failed=${JSON.stringify(again.failedStep)}`);
  }
  console.log('history-dir: ~/.local, ~/.local/share and ~/.local/share/nano are 700 and the history files 600 when nano makes them, as root and as cone, and the next nano remembers the search');
}
