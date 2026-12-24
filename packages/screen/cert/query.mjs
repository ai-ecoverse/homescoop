export default async function (ctx) {
  const { run, pty, assert, addUser } = ctx;
  await addUser({ name: 'cone' });
  for (const user of ['root', 'cone']) {
    const as = { cwd: user === 'root' ? '/root' : '/home/cone', user };
    const ask = async () =>
      run(['bash', '--norc', '-c', ['echo "[$(screen -S W -Q windows)]"', 'echo "[$(screen -S W -Q windows \'%n %t|\')]"', 'echo "[$(screen -S W -Q title)]"'].join('\n')], as);
    const start = await run(['bash', '--norc', '-c', 'screen -dmS W bash --norc; sleep 1; screen -S W -X screen -t two bash --norc; sleep 0.5'], as);
    assert.equal(start.status, 0, `${user}: ${start.stdout}${start.stderr}`);
    const detached = await ask();
    assert.equal(detached.stdout, '[]\n[0 bash|1 two|]\n[two]\n', `${user}: upstream lists no windows for -Q windows on a detached session (homescoop#662)`);
    const terminal = pty(['screen', '-r', 'W'], { ...as, steps: [{ expect: 'bash-5\\.3[$#]' }, { expect: 'asked-42', timeoutMs: 30000 }, { sleepMs: 200, write: '\x01d' }, { expect: 'detached from' }] });
    await new Promise((r) => setTimeout(r, 1000));
    const attached = await ask();
    const go = await run(['screen', '-S', 'W', '-X', 'stuff', 'echo asked-$((40+2))\r'], as);
    assert.equal(go.status, 0, `${user}: ${go.stderr}`);
    const r = await terminal;
    assert.equal(r.status, 0, `${user}: attached: status=${r.status} failed=${JSON.stringify(r.failedStep)}`);
    assert.equal(attached.stdout, '[0 bash  1* two]\n[0 bash|1 two|]\n[two]\n', `${user}: -Q windows lists the windows of an attached session`);
    const quit = await run(['screen', '-S', 'W', '-X', 'quit'], as);
    assert.equal(quit.status, 0, `${user}: ${quit.stderr}`);
  }
  console.log('query: -Q windows lists the windows of an attached session and nothing on a detached one, as upstream; -Q windows FORMAT and -Q title work on both, as root and as cone');
}
