export default async function (ctx) {
  const { run, assert, addUser } = ctx;
  await addUser({ name: 'cone' });
  for (const user of ['root', 'cone']) {
    const cwd = user === 'root' ? '/root' : '/home/cone';
    const r = await run(['bash', '--norc', '-c', [
      'rm -f F.log H.txt',
      `screen -L -Logfile ${cwd}/F.log -dmS L bash --norc; sleep 1`,
      'screen -S L -X stuff \'echo logged-$((6*7))\\n\'; sleep 1',
      `screen -S L -X hardcopy ${cwd}/H.txt; sleep 0.5`,
      'screen -S L -X quit; sleep 0.5',
    ].join('\n')], { cwd, user });
    assert.equal(r.status, 0, `${user}: ${r.stdout}${r.stderr}`);
    const show = async (f) => (await run(['cat', f], { cwd, user })).stdout;
    const hardcopy = await show('H.txt');
    const log = await show('F.log');
    assert.match(hardcopy, /^logged-42\s*$/m, `${user}: -X hardcopy has the window's output: ${JSON.stringify(hardcopy)}`);
    assert.match(log, /^logged-42\r?$/m, `${user}: -L -Logfile has the window's output: ${JSON.stringify(log)}`);
    const owner = await run(['stat', '-c', '%a %U %n', 'F.log', 'H.txt'], { cwd, user });
    assert.equal(owner.stdout, `644 ${user} F.log\n644 ${user} H.txt\n`, `${user}: both files belong to the user, and only the user can change them`);
  }
  console.log('stuff-log: -X stuff runs a command in the window; -X hardcopy and -L -Logfile both hold logged-42 and are 644, as root and as cone');
}
