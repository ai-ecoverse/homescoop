export default async function (ctx) {
  const { run, pty, assert, addUser } = ctx;
  await addUser({ name: 'cone' });
  for (const user of ['root', 'cone']) {
    const home = user === 'root' ? '/root' : '/home/cone';
    const sockets = `${home}/.screen`;
    const as = { cwd: home, user };
    const go = (argv) => run(argv, as);

    const ver = await go(['screen', '-v']);
    assert.equal(ver.status, 0);
    assert.equal(ver.stdout, 'Screen version 5.0.4 (build on 2026-12-21 20:56:00) \n', 'BUILD_DATE comes from source.epoch (SOURCE_DATE_EPOCH), not the build day');

    const none = await go(['screen', '-ls']);
    assert.equal(none.status, 1, `${user}: -ls rc=${none.status} out=${JSON.stringify(none.stdout)}`);
    assert.equal(none.stdout, `No Sockets found in ${sockets}.\n\r\n`);

    const start = await go(['screen', '-dmS', 'hs', 'sleep', '30']);
    assert.equal(start.status, 0, `${user}: -dmS rc=${start.status} out=${JSON.stringify(start.stdout + start.stderr)}`);
    let one = await go(['screen', '-ls']);
    for (let i = 0; i < 50 && one.status !== 0; i++) {
      await new Promise((r) => setTimeout(r, 100));
      one = await go(['screen', '-ls']);
    }
    assert.equal(one.status, 0, `${user}: -ls (one) rc=${one.status}`);
    assert.match(one.stdout, new RegExp(`^There is a screen on:\\r\\n\\t\\d+\\.hs\\t\\([^)]+\\)\\n1 Socket in ${sockets.replace('.', '\\.')}\\.\\r\\n$`));
    const quit = await go(['screen', '-S', 'hs', '-X', 'quit']);
    assert.equal(quit.status, 0, `${user}: -X quit rc=${quit.status} out=${JSON.stringify(quit.stdout + quit.stderr)}`);
    let gone = await go(['screen', '-ls']);
    for (let i = 0; i < 50 && gone.status === 0; i++) {
      await new Promise((r) => setTimeout(r, 100));
      gone = await go(['screen', '-ls']);
    }
    assert.equal(gone.status, 1);
    assert.equal(gone.stdout, `No Sockets found in ${sockets}.\n\r\n`);

    const ids = await go(['bash', '-c', [
      `screen -dmS w bash --norc -c "echo \\$PPID \\$\\$ > ${home}/ids; sleep 20"`,
      `for i in 1 2 3 4 5 6 7 8 9 10; do [ -s ${home}/ids ] && break; sleep 0.2; done`,
      `screen -ls; read ppid self < ${home}/ids; echo "ids $ppid $self"`,
      'echo "cmd $(tr "\\0" " " < /proc/$self/cmdline)"',
      'screen -S w -X quit',
    ].join('; ')]);
    assert.equal(ids.status, 0, `${user}: window ids rc=${ids.status} stderr=${ids.stderr}`);
    const server = Number(/^\t(\d+)\.w\t/m.exec(ids.stdout)?.[1]);
    const [, ppid, self] = /^ids (\d+) (\d+)$/m.exec(ids.stdout) ?? [];
    assert.ok(server > 0, `${user}: no session in ${JSON.stringify(ids.stdout)}`);
    assert.equal(Number(ppid), server, `${user}: window's parent is not the screen server: ${JSON.stringify(ids.stdout)}`);
    assert.match(ids.stdout, /^cmd sleep 20 $/m, `${user}: /proc/${self} is not the window program: ${JSON.stringify(ids.stdout + ids.stderr)}`);

    const s = await pty(['screen', 'bash', '--norc', '-i'], {
      ...as,
      steps: [
        { expect: 'bash-5\\.3[$#] ' },
        { write: 'echo in-$((6*7))\r' },
        { expect: 'in-42' },
        { expect: 'bash-5\\.3[$#] ', write: 'exit\r' },
      ],
      timeoutMs: 10000,
    });
    assert.equal(s.status, 0, `${user}: pty status=${s.status} failed=${JSON.stringify(s.failedStep)} out=${JSON.stringify(s.out.slice(-300))}`);
    assert.match(s.out, /\x1b\[\?1049h/, 'screen switches to the alternate screen');
    assert.match(s.out, /\[screen is terminating\]\r\n$/);
  }
  console.log('checklist: -v, -ls, -dmS, -X quit, the window program under the screen server, and a shell in a window, as root and as cone');
}
