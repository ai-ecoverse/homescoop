export default async function (ctx) {
  const { run, assert, addUser } = ctx;
  const cone = await addUser({ name: 'cone' });
  const ctwo = await addUser({ name: 'ctwo' });
  const home = '/home/cone';
  const sh = (script, user, cwd = home) => run(['bash', '-c', script], { cwd, ...(user && { user }) });
  const exp = async (argv, user, cwd, status, stdout, stderr) => {
    const r = await run(argv, { cwd, ...(user && { user }) });
    const what = `${user ?? 'root'}: ${argv.join(' ')}`;
    assert.equal(r.stdout, stdout, `${what}: stdout (stderr=${r.stderr})`);
    assert.equal(r.stderr, stderr, `${what}: stderr`);
    assert.equal(r.status, status, `${what}: rc`);
  };
  const denied = (path) => `rg: ${path}: Permission denied (os error 2)\n`;
  const ioDenied = (path) => `rg: ${path}: IO error for operation on ${path}: Permission denied (os error 2)\n`;

  const mine = await sh([
    'mkdir -p notes/sub',
    'printf "needle one\\nhay\\n" > notes/a.txt',
    'printf "hay\\nneedle two\\n" > notes/sub/b.txt',
    'printf "secret beta\\n" > priv.txt',
    'chmod 600 priv.txt',
    'stat -c "%a %u:%g %n" . notes/a.txt priv.txt',
  ].join(' && '), 'cone');
  assert.equal(mine.status, 0, `cone: setup in ~: ${mine.stderr}`);
  const ids = `${cone.uid}:${cone.gid}`;
  assert.equal(mine.stdout, `700 ${ids} .\n644 ${ids} notes/a.txt\n600 ${ids} priv.txt\n`, "cone's home is 0700 and its files are cone's");

  const theirs = await sh([
    'mkdir -p /srv/rg/locked',
    'printf "open beta\\n" > /srv/rg/open.txt',
    'printf "root beta\\n" > /srv/rg/root.txt',
    'printf "deep beta\\n" > /srv/rg/locked/deep.txt',
    'printf "root beta\\n" > /root/r.txt',
    'chmod 600 /srv/rg/root.txt /root/r.txt',
    'chmod 700 /srv/rg/locked',
    'stat -c "%a %u:%g %n" /srv/rg /srv/rg/open.txt /srv/rg/root.txt /srv/rg/locked /root /root/r.txt',
  ].join(' && '), undefined, '/');
  assert.equal(theirs.status, 0, `root: setup: ${theirs.stderr}`);
  assert.equal(theirs.stdout, '755 0:0 /srv/rg\n644 0:0 /srv/rg/open.txt\n600 0:0 /srv/rg/root.txt\n700 0:0 /srv/rg/locked\n700 0:0 /root\n600 0:0 /root/r.txt\n');
  const two = await sh('mkdir -p /tmp/ctwo && printf "two beta\\n" > /tmp/ctwo/two.txt && chmod 600 /tmp/ctwo/two.txt && stat -c "%a %u:%g %n" /tmp/ctwo /tmp/ctwo/two.txt', 'ctwo', '/home/ctwo');
  assert.equal(two.stdout, `755 ${ctwo.uid}:${ctwo.gid} /tmp/ctwo\n600 ${ctwo.uid}:${ctwo.gid} /tmp/ctwo/two.txt\n`, `ctwo: setup: ${two.stderr}`);

  await exp(['rg', '-n', '--sort=path', 'needle', 'notes'], 'cone', home, 0, 'notes/a.txt:1:needle one\nnotes/sub/b.txt:2:needle two\n', '');
  await exp(['rg', '-c', 'beta', 'priv.txt'], 'cone', home, 0, '1\n', '');
  await exp(['rg', '--files', '--sort=path'], 'cone', home, 0, 'notes/a.txt\nnotes/sub/b.txt\npriv.txt\n', '');
  await exp(['rg', 'zzz', 'notes'], 'cone', home, 1, '', '');

  await exp(['rg', 'beta', '/home/cone/priv.txt'], 'ctwo', '/home/ctwo', 2, '', ioDenied('/home/cone/priv.txt'));
  await exp(['rg', 'beta', '/home/cone'], 'ctwo', '/home/ctwo', 2, '', ioDenied('/home/cone'));
  await exp(['rg', 'beta', '/tmp/ctwo/two.txt'], 'cone', home, 2, '', denied('/tmp/ctwo/two.txt'));
  await exp(['rg', 'beta', '/srv/rg/root.txt'], 'cone', home, 2, '', denied('/srv/rg/root.txt'));
  await exp(['rg', 'beta', '/root/r.txt'], 'cone', home, 2, '', ioDenied('/root/r.txt'));
  await exp(['rg', '-n', '--sort=path', 'beta', '/srv/rg'], 'cone', home, 2, '/srv/rg/open.txt:1:open beta\n', `${ioDenied('/srv/rg/locked')}${denied('/srv/rg/root.txt')}`);
  await exp(['rg', '-n', '--sort=path', 'beta', '/srv/rg'], undefined, home, 0, '/srv/rg/locked/deep.txt:1:deep beta\n/srv/rg/open.txt:1:open beta\n/srv/rg/root.txt:1:root beta\n', '');
  await exp(['rg', '-c', 'beta', '/tmp/ctwo/two.txt'], 'ctwo', '/home/ctwo', 0, '1\n', '');
  console.log("users: cone's rg -n, -c, --files and a no-match in ~ match ripgrep 16.0.0 -j1; ctwo's rg on cone's 0600 file in its 0700 home, cone's on ctwo's and root's 0600 files, /root/r.txt and root's 0700 /srv/rg/locked are rc 2 with upstream's Permission denied, where root finds all three");
}
