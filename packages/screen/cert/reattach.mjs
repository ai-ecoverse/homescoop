export default async function (ctx) {
  const { run, pty, assert, addUser } = ctx;
  await addUser({ name: 'cone' });
  for (const user of ['root', 'cone']) {
    const as = { cwd: user === 'root' ? '/root' : '/home/cone', user };

    const a = await pty(['screen', '-S', 'ra', 'bash', '--norc', '-i'], {
      ...as,
      steps: [
        { expect: 'bash-5\\.3[$#] ' },
        { write: 'echo first-$((1+1))\r' },
        { expect: 'first-2' },
        { expect: 'bash-5\\.3[$#] ', write: '\x01d' },
        { expect: '\\[detached from \\d+\\.ra\\]' },
      ],
      timeoutMs: 10000,
    });
    assert.equal(a.status, 0, `${user}: detach status=${a.status} failed=${JSON.stringify(a.failedStep)} out=${JSON.stringify(a.out.slice(-300))}`);
    const ls = await run(['screen', '-ls'], as);
    assert.match(ls.stdout, /\t\d+\.ra\t\(Detached\)/, `${user}: -ls after detach: ${JSON.stringify(ls.stdout)}`);

    const b = await pty(['bash', '--norc', '-i'], {
      ...as,
      steps: [
        { expect: 'bash-5\\.3[$#] ' },
        { write: 't=$(tty); screen -S ra -X stuff "ls $t >vis 2>&1; echo vis-done >>vis"$\'\\r\'; sleep 1; cat vis\r' },
        { expect: 'vis-done' },
        { expect: 'bash-5\\.3[$#] ', write: 'screen -r ra\r' },
        { sleepMs: 1500, write: 'echo "sty=[$STY]"\r' },
        { expect: 'sty=\\[' },
        { sleepMs: 300, write: 'exit\r' },
        { sleepMs: 800, write: 'exit\r' },
      ],
      timeoutMs: 8000,
    });
    const vis = (await run(['cat', 'vis'], as)).stdout;
    assert.ok(!b.failedStep, `${user}: terminal B failed at ${JSON.stringify(b.failedStep)} out=${JSON.stringify(b.out.slice(-400))}`);
    assert.doesNotMatch(vis, /No such file|cannot access/, `${user}: terminal B's device is not visible from the session: ${JSON.stringify(vis)}`);
    assert.match(b.out, /sty=\[\d+\.ra\]/, `${user}: screen -r did not attach: ${JSON.stringify(b.out.slice(-400))}`);
    const afterAttach = b.out.slice(b.out.indexOf('screen -r ra'));
    assert.match(afterAttach, /first-2/, `${user}: reattached window lost A's output: ${JSON.stringify(afterAttach.slice(0, 400))}`);
    assert.match(b.out, /\[screen is terminating\]/, `${user}: reattached screen did not terminate cleanly`);
    const gone = await run(['screen', '-ls'], as);
    assert.match(gone.stdout, /No Sockets found/, `${user}: session left behind: ${JSON.stringify(gone.stdout)}`);
  }
  console.log('reattach: a session detached in terminal A is attached from terminal B with A\'s output on screen, and ends cleanly, as root and as cone');
}
