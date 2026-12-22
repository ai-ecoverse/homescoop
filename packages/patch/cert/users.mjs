const PATCH = `--- a/src/f.txt
+++ b/src/f.txt
@@ -1,3 +1,4 @@
 one
-two
+TWO
 three
+four
`;

export default async function (ctx) {
  const { run, assert, addUser } = ctx;
  const cone = await addUser({ name: 'cone' });
  const home = '/home/cone';
  const ids = `${cone.uid}:${cone.gid}`;
  const ORIG = 'one\ntwo\nthree\n';
  const NEW = 'one\nTWO\nthree\nfour\n';
  const sh = (script, user, stdin) => run(['bash', '-c', script], { cwd: home, ...(user && { user }), ...(stdin !== undefined && { stdin }) });
  const exp = async (script, user, status, stdout, stderr = '') => {
    const r = await sh(script, user);
    const what = `${user ?? 'root'}: ${script}`;
    assert.equal(r.stdout, stdout, `${what}: stdout`);
    assert.equal(r.stderr, stderr, `${what}: stderr`);
    assert.equal(r.status, status, `${what}: rc`);
  };

  const made = await sh('cat > fix.patch && mkdir -p mine/src && printf "one\\ntwo\\nthree\\n" > mine/src/f.txt', 'cone', PATCH);
  assert.equal(made.status, 0, `cone: fix.patch and mine/src/f.txt: ${made.stderr}`);
  await exp('cd mine && patch -b -p1 < ../fix.patch', 'cone', 0, 'patching file src/f.txt\n');
  await exp('cd mine && cat src/f.txt && cat src/f.txt.orig && stat -c "%a %u:%g %n" src/f.txt src/f.txt.orig', 'cone', 0,
    `${NEW}${ORIG}644 ${ids} src/f.txt\n644 ${ids} src/f.txt.orig\n`);
  await exp('cd mine && patch -p1 -R < ../fix.patch && cat src/f.txt', 'cone', 0, `patching file src/f.txt\n${ORIG}`);

  await exp('mkdir -p theirs/src && printf "one\\ntwo\\nthree\\n" > theirs/src/f.txt && chmod 644 theirs/src/f.txt && stat -c "%a %u:%g %n" theirs/src theirs/src/f.txt', undefined, 0,
    '755 0:0 theirs/src\n644 0:0 theirs/src/f.txt\n');
  const refused = await sh('cd theirs && patch -p1 < ../fix.patch', 'cone');
  assert.equal(refused.status, 2, `cone: patch on root's 0644 theirs/src/f.txt: rc=${refused.status} stdout=${refused.stdout}`);
  assert.equal(refused.stdout, 'File src/f.txt is read-only; trying to patch anyway\n', "cone: patch on root's file: stdout");
  assert.match(refused.stderr, /^patch: \*\*\*\* Can't create temporary file src\/f\.txt\.o\w+ : Permission denied\n$/, "cone: patch on root's file: stderr");
  await exp('cd theirs && ls src && cat src/f.txt && stat -c "%a %u:%g" src/f.txt', 'cone', 0, `f.txt\n${ORIG}644 0:0\n`);

  await exp('cp fix.patch root.patch && chmod 600 root.patch && stat -c "%a %u:%g %n" root.patch', undefined, 0, '600 0:0 root.patch\n');
  await exp('cd mine && patch -p1 -i ../root.patch', 'cone', 2, '', "patch: **** Can't open patch file ../root.patch : Permission denied\n");
  await exp('cd mine && cat src/f.txt', 'cone', 0, ORIG);

  const bob = await addUser({ name: 'bob' });
  const asBob = (script, stdin) => run(['bash', '-c', script], { cwd: '/home/bob', user: 'bob', ...(stdin !== undefined && { stdin }) });
  await exp('stat -c "%a %u:%g %n" /home/cone /home/bob', undefined, 0, `700 ${ids} /home/cone\n700 ${bob.uid}:${bob.gid} /home/bob\n`);
  const own = await asBob('cat > fix.patch', PATCH);
  assert.equal(own.status, 0, `bob: ~/fix.patch: ${own.stderr}`);
  const bobs = [
    ['patch /home/cone/mine/src/f.txt fix.patch', /^patch: \*\*\*\* Can't create temporary file \/home\/cone\/mine\/src\/f\.txt\.o\w+ : Permission denied\n$/],
    ['patch -p1 -d /home/cone/mine -i /home/bob/fix.patch', /^patch: \*\*\*\* Can't change to directory \/home\/cone\/mine : Permission denied\n$/],
    ['patch -p1 -i /home/cone/fix.patch', /^patch: \*\*\*\* Can't open patch file \/home\/cone\/fix\.patch : Permission denied\n$/],
  ];
  for (const [script, stderr] of bobs) {
    const r = await asBob(script);
    assert.equal(r.status, 2, `bob: ${script}: rc=${r.status} stdout=${r.stdout} stderr=${r.stderr}`);
    assert.equal(r.stdout, '', `bob: ${script}: stdout`);
    assert.match(r.stderr, stderr, `bob: ${script}: stderr`);
  }
  await exp('cd mine && ls src && cat src/f.txt && stat -c "%a %u:%g" src/f.txt', 'cone', 0, `f.txt\nf.txt.orig\n${ORIG}644 ${ids}\n`);

  await exp('cd theirs && patch -p1 < ../fix.patch && cat src/f.txt', undefined, 0, `patching file src/f.txt\n${NEW}`);
  console.log("users: cone's patch -b and -R in ~ (files and .orig are cone's); on root's 0644 file in root's directory it is 'Can't create temporary file … Permission denied', rc 2, and the file stays as it was; root's 0600 patch file is 'Can't open patch file … Permission denied', rc 2; bob can't patch cone's file behind cone's 0700 home, nor read cone's patch file, rc 2 'Permission denied', and cone's file stays as it was; root patches its own file");
}
