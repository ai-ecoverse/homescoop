export default async function (ctx) {
  const { run, write, assert, addUser } = ctx;
  await addUser({ name: 'cone' });
  const home = '/home/cone';
  await write('home/cone/hay.txt', 'alpha\nbeta\ngamma\n');
  await write('home/cone/notes/a.txt', 'needle one\nhay\n');
  await write('home/cone/notes/sub/b.txt', 'hay\nneedle two\n');
  const as = (argv, user) => run(argv, { cwd: home, ...(user && { user }) });
  const exp = async (argv, user, status, stdout, stderr) => {
    const r = await as(argv, user);
    const what = `${user ?? 'root'}: ${argv.join(' ')}`;
    assert.equal(r.status, status, `${what}: rc=${r.status} stderr=${r.stderr}`);
    assert.equal(r.stdout, stdout, `${what}: stdout`);
    assert.equal(r.stderr, stderr, `${what}: stderr`);
    return r;
  };
  await exp(['grep', '-n', 'beta', 'hay.txt'], 'cone', 0, '2:beta\n', '');
  await exp(['grep', '-c', 'a', 'hay.txt'], 'cone', 0, '3\n', '');
  await exp(['grep', '-c', 'delta', 'hay.txt'], 'cone', 1, '0\n', '');
  const rec = await as(['grep', '-rn', 'needle', 'notes'], 'cone');
  assert.equal(rec.status, 0, `cone: grep -rn needle notes: rc=${rec.status} stderr=${rec.stderr}`);
  assert.equal(rec.stderr, '', 'cone: grep -rn needle notes: stderr');
  assert.deepEqual(rec.stdout.split('\n').sort(), ['', 'notes/a.txt:1:needle one', 'notes/sub/b.txt:2:needle two'], 'cone: grep -rn needle notes');
  await exp(['grep', '-r', 'homescoop-needle', '/root'], undefined, 1, '', '');
  await exp(['grep', '-r', 'homescoop-needle', '/root'], 'cone', 2, '', 'grep: /root: Permission denied\n');
  console.log("users: cone's grep -n, -c and -rn in ~ match GNU grep 3.12; grep -r /root is 'grep: /root: Permission denied', rc 2, where root's finds nothing, rc 1");
}
