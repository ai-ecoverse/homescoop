export default async function (ctx) {
  const { run, pty, assert, addUser } = ctx;
  await addUser({ name: 'cone' });
  await addUser({ name: 'dan' });
  const as = (user, script) => run(['bash', '--norc', '-c', script], { cwd: user === 'root' ? '/root' : `/home/${user}`, user });
  const refused = 'Must run suid root for multiuser support.\r\n';

  const start = await as('cone', 'screen -dmS shared bash --norc -i; sleep 0.5; screen -S shared -X multiuser on; sleep 0.3; screen -ls; stat -c "%a %U %n" ~ ~/.screen');
  assert.match(start.stdout, /\d+\.shared\t\(Multi, detached\)/, `cone turns multiuser on: ${start.stdout}${start.stderr}`);
  assert.match(start.stdout, /^700 cone \/home\/cone\n700 cone \/home\/cone\/\.screen$/m, `cone's home and socket directory stay private: ${start.stdout}`);

  const dan = await as('dan', 'screen -ls cone/; echo "rc=$?"; screen -S cone/shared -X title dan; echo "rc=$?"');
  assert.equal(dan.stdout + dan.stderr, `${refused}rc=1\n${refused}rc=1\n`, 'dan gets one clear refusal per command');
  const attach = await pty(['screen', '-x', 'cone/shared'], { cwd: '/home/dan', user: 'dan' });
  assert.equal(attach.status, 1, `dan -x: status=${attach.status}`);
  assert.match(attach.out, /^Must run suid root for multiuser support\./, `dan -x cone/shared is refused: ${JSON.stringify(attach.out)}`);

  const title = async () => (await as('cone', 'screen -S shared -Q title')).stdout;
  await as('root', 'screen -S cone/shared -X title root; sleep 0.3');
  assert.equal(await title(), 'bash', 'root is not on the session\'s list, so its command changes nothing');
  const added = await as('cone', 'screen -S shared -X acladd root; sleep 0.3');
  assert.equal(added.status, 0, added.stderr);
  await as('root', 'screen -S cone/shared -X title root; sleep 0.3');
  assert.equal(await title(), 'root', 'after acladd root, the same command works');

  const end = await as('cone', 'screen -S shared -X multiuser off; sleep 0.3; screen -ls; screen -S shared -X quit; sleep 0.3; screen -ls');
  assert.match(end.stdout, /\d+\.shared\t\(Detached\)/, `multiuser off: ${end.stdout}`);
  assert.match(end.stdout, /No Sockets found in \/home\/cone\/\.screen\.\s*$/, `cone quits the session: ${end.stdout}`);
  console.log('multiuser: another user is refused with one message and the session goes on; root\'s commands work only after acladd root');
}
