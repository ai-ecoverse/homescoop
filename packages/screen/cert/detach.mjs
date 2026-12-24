export default async function (ctx) {
  const { run, pty, assert, addUser } = ctx;
  await addUser({ name: 'cone' });
  for (const user of ['root', 'cone']) {
    const as = { cwd: user === 'root' ? '/root' : '/home/cone', user };
    const ls = async () => (await run(['screen', '-ls'], as)).stdout;
    const until = async (what, re) => {
      let out = '';
      for (let i = 0; i < 40; i++) {
        out = await ls();
        if (re.test(out)) return;
        await new Promise((r) => setTimeout(r, 200));
      }
      assert.fail(`${user}: ${what}: ${JSON.stringify(out)}`);
    };
    const start = await run(['screen', '-dmS', 'far', 'bash', '--norc', '-i'], as);
    assert.equal(start.status, 0, `${user}: -dmS: ${start.stderr}`);
    for (const [how, message] of [['-d', '\\[remote detached from \\d+\\.far\\]'], ['-D', '\\[remote power detached from \\d+\\.far\\]']]) {
      const terminal = pty(['screen', '-r', 'far'], { ...as, steps: [{ expect: 'bash-5\\.3[$#]' }, { expect: message, timeoutMs: 15000 }], timeoutMs: 5000 });
      await until('the session is attached', /\.far\t\(Attached\)/);
      const d = await run(['screen', how, 'far'], as);
      assert.equal(d.status, 0, `${user}: screen ${how} rc=${d.status}: ${d.stdout}${d.stderr}`);
      const r = await terminal;
      assert.ok(!r.failedStep, `${user}: screen ${how} far detaches the session in the other terminal: out=${JSON.stringify(r.out.slice(-200))}`);
      await until(`the session is detached after ${how}`, /\.far\t\(Detached\)/);
    }
    const first = pty(['screen', '-r', 'far'], { ...as, steps: [{ expect: 'bash-5\\.3[$#]' }, { expect: '\\[remote detached from \\d+\\.far\\]', timeoutMs: 15000 }], timeoutMs: 5000 });
    await until('the session is attached again', /\.far\t\(Attached\)/);
    const second = await pty(['screen', '-d', '-r', 'far'], {
      ...as,
      steps: [{ sleepMs: 1500, write: 'echo moved-$((40+2))\r' }, { expect: 'moved-42' }, { expect: 'bash-5\\.3[$#]', write: 'exit\r' }, { expect: '\\[screen is terminating\\]' }],
      timeoutMs: 10000,
    });
    const moved = await first;
    assert.ok(!moved.failedStep, `${user}: screen -d -r far detaches the first terminal: out=${JSON.stringify(moved.out.slice(-200))}`);
    assert.equal(second.status, 0, `${user}: screen -d -r far attaches here: status=${second.status} failed=${JSON.stringify(second.failedStep)} out=${JSON.stringify(second.out.slice(-200))}`);
    await until('no session is left', /No Sockets found/);
  }
  console.log('detach: screen -d, -D and -d -r take a session away from another terminal, as root and as cone');
}
