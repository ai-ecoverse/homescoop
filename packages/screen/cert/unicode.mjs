const line = 'e\u0301 a\u0308 o\u0302 n\u0303 \u4e2d \ud83d\ude00 end';

export default async function (ctx) {
  const { run, pty, assert, addUser } = ctx;
  await addUser({ name: 'cone' });
  for (const user of ['root', 'cone']) {
    const as = { cwd: user === 'root' ? '/root' : '/home/cone', user };
    const setup = await run(['bash', '-c', 'cat > text; screen -U -dmS U bash --norc -i; sleep 0.5'], { ...as, stdin: `${line}\n` });
    assert.equal(setup.status, 0, `${user}: setup: ${setup.stderr}`);
    const terminal = await pty(['screen', '-U', '-r', 'U'], {
      ...as,
      steps: [{ expect: 'bash-5\\.3[$#]' }, { write: 'cat text\r' }, { expect: ' end' }, { sleepMs: 300, write: '\x01d' }, { expect: 'detached from' }],
    });
    assert.equal(terminal.status, 0, `${user}: status=${terminal.status} failed=${JSON.stringify(terminal.failedStep)}`);
    assert.ok(terminal.out.includes(line), `${user}: letters with combining accents, a wide character and an emoji reach the terminal as they are: ${JSON.stringify(terminal.out.slice(-300))}`);
    const quit = await run(['screen', '-S', 'U', '-X', 'quit'], as);
    assert.equal(quit.status, 0, `${user}: ${quit.stderr}`);
  }
  console.log('unicode: combining accents, a wide character and an emoji in a window reach the terminal as they are, as root and as cone');
}
