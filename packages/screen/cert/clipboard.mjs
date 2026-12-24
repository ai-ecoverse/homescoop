export default async function (ctx) {
  const { run, pty, assert, addUser } = ctx;
  await addUser({ name: 'cone' });
  for (const user of ['root', 'cone']) {
    const as = { cwd: user === 'root' ? '/root' : '/home/cone', user };
    const copy = '\x1b]52;c;aGVsbG8=\x07';
    const setup = await run(['bash', '-c', 'cat > copy'], { ...as, stdin: `${copy}done-copying\n` });
    assert.equal(setup.status, 0, `${user}: setup: ${setup.stderr}`);
    const r = await pty(['screen', 'bash', '--norc', '-i'], {
      ...as,
      steps: [{ expect: 'bash-5\\.3[$#]' }, { write: 'cat copy\r' }, { expect: 'done-copying' }, { sleepMs: 300, write: '\x01c' }, { sleepMs: 1500, write: '\x010' }, { expect: 'aGVsbG8=' }, { sleepMs: 300, write: 'exit\r' }, { sleepMs: 1000, write: 'exit\r' }, { expect: '\\[screen is terminating\\]' }],
    });
    assert.ok(r.out.includes(copy), `${user}: a program in a window can set the terminal's clipboard: ${JSON.stringify(r.out.slice(-300))}`);
    assert.equal(r.status, 0, `${user}: status=${r.status} failed=${JSON.stringify(r.failedStep)}`);
    assert.equal(r.out.split(copy).length - 1, 2, `${user}: upstream sends a window's last copy again on the way back to it`);
  }
  console.log('clipboard: a program in a window can set the terminal\'s clipboard (OSC 52), and screen sends it again on the way back to that window, as upstream, as root and as cone');
}
