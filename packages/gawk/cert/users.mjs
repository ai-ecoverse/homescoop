export default async function (ctx) {
  const { run, assert, addUser } = ctx;
  const cone = await addUser({ name: 'cone' });
  const home = '/home/cone';
  const as = (argv, user) => run(argv, { cwd: home, ...(user && { user }) });
  const ok = (r, what) => {
    assert.equal(r.status, 0, `${what}: rc=${r.status} stderr=${r.stderr}`);
    assert.equal(r.stderr, '', `${what}: stderr`);
  };

  const made = await as(['gawk', 'BEGIN { for (i = 1; i <= 3; i++) print i > "nums" }'], 'cone');
  ok(made, 'cone: gawk print > nums');
  assert.equal(made.stdout, '');
  const sum = await as(['gawk', '{ s += $1; print $1 * 2 > "doubled" } END { close("doubled"); while ((getline l < "doubled") > 0) printf "%s ", l; print "sum", s }', 'nums'], 'cone');
  ok(sum, 'cone: gawk reads nums, print > doubled, getline < doubled');
  assert.equal(sum.stdout, '2 4 6 sum 6\n', 'cone: gawk reads and writes files in ~');
  const owners = await as(['stat', '-c', '%u:%g %n', 'nums', 'doubled'], 'cone');
  const ids = `${cone.uid}:${cone.gid}`;
  assert.equal(owners.stdout, `${ids} nums\n${ids} doubled\n`, `cone: the files gawk wrote are cone's: ${owners.stderr}`);

  const secret = await as(['bash', '-c', 'printf "s\\n" > secret && chmod 600 secret && stat -c "%a %u:%g" secret']);
  assert.equal(secret.stdout, '600 0:0\n', `root: secret: rc=${secret.status} stderr=${secret.stderr}`);
  const mine = await as(['gawk', '{ print }', 'secret']);
  ok(mine, 'root: gawk reads its 0600 secret');
  assert.equal(mine.stdout, 's\n');
  const denied = await as(['gawk', '{ print }', 'secret'], 'cone');
  assert.equal(denied.status, 2, `cone: gawk on root's 0600 secret: rc=${denied.status} stdout=${denied.stdout}`);
  assert.equal(denied.stdout, '', 'cone: gawk on root\'s 0600 secret: stdout');
  assert.equal(denied.stderr, "gawk: fatal: cannot open file `secret' for reading: Permission denied\n", "cone: gawk on root's 0600 secret: stderr");
  console.log("users: cone's gawk reads and writes (print > file, getline < file) its files in ~; on root's 0600 file it is 'cannot open file `secret' for reading: Permission denied', rc 2");
}
