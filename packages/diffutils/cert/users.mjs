export default async function (ctx) {
  const { run, assert, addUser } = ctx;
  const cone = await addUser({ name: 'cone' });
  const home = '/home/cone';
  const sh = (script, user) => run(['bash', '-c', script], { cwd: home, ...(user && { user }) });
  const setup = await sh([
    'printf "a\\nb\\nc\\n" > x', 'printf "a\\nB\\nc\\n" > y', 'printf "a\\nb\\nC\\n" > z', 'printf "a\\nB\\nc\\nd\\n" > y4',
    'mkdir -p A/s B/s', 'printf "1\\n" > A/s/f', 'printf "2\\n" > B/s/f', 'printf "o\\n" > A/only',
    'stat -c "%u:%g %n" x y4 A/s',
  ].join(' && '), 'cone');
  assert.equal(setup.status, 0, `cone: setup rc=${setup.status} stderr=${setup.stderr}`);
  const ids = `${cone.uid}:${cone.gid}`;
  assert.equal(setup.stdout, `${ids} x\n${ids} y4\n${ids} A/s\n`, "cone's files in ~ are cone's");
  const lock = await sh('chown 0:0 A/s && chmod 700 A/s && stat -c "%a %u:%g" A/s');
  assert.equal(lock.stdout, '700 0:0\n', `root: lock A/s: rc=${lock.status} stderr=${lock.stderr}`);

  const exp = async (script, user, status, stdout, stderr) => {
    const r = await sh(script, user);
    const who = user ?? 'root';
    assert.equal(r.status, status, `${who}: ${script}: rc=${r.status} stderr=${r.stderr}`);
    assert.equal(r.stdout, stdout, `${who}: ${script}: stdout`);
    assert.equal(r.stderr, stderr, `${who}: ${script}: stderr`);
  };
  await exp('diff -u --label x --label y4 x y4', 'cone', 1, '--- x\n+++ y4\n@@ -1,3 +1,4 @@\n a\n-b\n+B\n c\n+d\n', '');
  await exp('cmp x y', 'cone', 1, 'x y differ: char 3, line 2\n', '');
  await exp('diff3 -m y x z', 'cone', 1, 'a\n<<<<<<< y\nB\nc\n||||||| x\nb\nc\n=======\nb\nC\n>>>>>>> z\n', '');
  await exp('diff -r A B', undefined, 1, 'Only in A: only\ndiff -r A/s/f B/s/f\n1c1\n< 1\n---\n> 2\n', '');
  await exp('diff -r A B', 'cone', 2, 'Only in A: only\n', 'diff: A/s: Permission denied\n');
  console.log("users: cone's diff -u, cmp and diff3 -m on its files in ~ match GNU diffutils 3.12; diff -r on root's 0700 A/s is 'diff: A/s: Permission denied', rc 2, where root's gives the diff, rc 1");
}
