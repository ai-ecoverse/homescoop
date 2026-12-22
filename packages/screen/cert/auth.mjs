const refused = "This screen can't check passwords, so authentication stays off.\r\n";

export default async function (ctx) {
  const { run, pty, assert, addUser } = ctx;
  await addUser({ name: 'cone' });
  for (const user of ['root', 'cone']) {
    const as = { cwd: user === 'root' ? '/root' : '/home/cone', user };
    const sh = async (script) => {
      const r = await run(['bash', '--norc', '-c', script], as);
      return r.stdout + r.stderr;
    };
    const opens = async (what, name, typed = '') => {
      const n = `${what.length}${name.length}`;
      const r = await pty(['screen', '-r', name], {
        ...as,
        steps: [{ expect: 'bash-5\\.3[$#]' }, { write: `echo open-$((${n}+1))\r` }, { expect: `open-${Number(n) + 1}` }, ...(typed ? [{ write: typed }, { expect: "This screen can't check passwords, so authentication stays off\\." }] : []), { sleepMs: 200, write: '\x01d' }, { expect: 'detached from' }],
      });
      assert.equal(r.status, 0, `${user}: ${what}: screen -r ${name} opens without a password: status=${r.status} failed=${JSON.stringify(r.failedStep)} out=${JSON.stringify(r.out.slice(-200))}`);
      assert.doesNotMatch(r.out, /Password:/, `${user}: ${what}: no password prompt`);
    };

    assert.equal(await sh('screen -P -dmS never sleep 30; echo "rc=$?"; screen -ls'), `This screen can't check passwords. Start it without -P.\r\nrc=1\nNo Sockets found in ${as.cwd}/.screen.\n\r\n`, `${user}: screen -P is refused and starts nothing`);

    await sh('screen -dmS open bash --norc -i; sleep 0.5');
    assert.equal(await sh('screen -S open -X auth on; echo "rc=$?"'), `${refused}rc=1\n`, `${user}: -X auth on is refused`);
    await opens('after -X auth on', 'open');
    await sh('screen -S open -X eval "auth on"; sleep 0.3');
    await opens('after -X eval "auth on"', 'open');
    await opens('auth on in the command line', 'open', '\x01:auth on\r');
    await opens('after auth on in the command line', 'open');
    assert.equal(await sh('screen -S open -X auth off; echo "rc=$?"'), 'rc=0\n', `${user}: auth off still works`);
    await opens('after auth off', 'open');

    await sh('echo "auth on" > .screenrc; screen -dmS rc bash --norc -i; sleep 0.5');
    await opens('with auth on in ~/.screenrc', 'rc');
    await sh('rm .screenrc');
    assert.equal(await sh('for s in open rc; do screen -S $s -X quit; echo "rc=$?"; done'), 'rc=0\nrc=0\n', `${user}: both sessions are still there and quit`);
  }
  console.log('auth: screen -P, auth on with -X and in the command line are refused with a message, auth on in ~/.screenrc turns nothing on, and every session opens without a password, as root and as cone');
}
