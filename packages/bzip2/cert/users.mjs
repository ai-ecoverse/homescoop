export default async function (ctx) {
  const { run, assert, addUser } = ctx;
  const cone = await addUser({ name: 'cone' });
  const home = '/home/cone';
  const ids = `${cone.uid}:${cone.gid}`;
  const sh = (script, user) => run(['bash', '-c', script], { cwd: home, ...(user && { user }) });
  const exp = async (script, user, status, stdout, stderr) => {
    const r = await sh(script, user);
    const who = user ?? 'root';
    assert.equal(r.status, status, `${who}: ${script}: rc=${r.status} stderr=${r.stderr}`);
    assert.equal(r.stdout, stdout, `${who}: ${script}: stdout`);
    assert.equal(r.stderr, stderr, `${who}: ${script}: stderr`);
  };

  await exp('stat -c "%a %u:%g" "$HOME"', 'cone', 0, `700 ${ids}\n`, '');
  await exp('seq 1 20000 > data && bzip2 -k data && stat -c "%a %u:%g %s %n" data data.bz2', 'cone', 0, `644 ${ids} 108894 data\n644 ${ids} 25147 data.bz2\n`, '');
  await exp('sha256sum data.bz2', 'cone', 0, '11bc453662b7f78536302ebf0145b83c014cc0ba3a06419bfe64d1268712106a  data.bz2\n', '');
  await exp('bzip2 -t data.bz2', 'cone', 0, '', '');
  await exp('bzip2 -dc data.bz2 | sha256sum; sha256sum < data', 'cone', 0, 'f6351f5ead9a700e34275480b3856ea738122a7c57bdeb744a631251c069587a  -\n'.repeat(2), '');

  await exp('seq 1 20000 > /root/secret && bzip2 -k /root/secret && stat -c "%a %u:%g %n" /root /root/secret /root/secret.bz2', undefined, 0, '700 0:0 /root\n644 0:0 /root/secret\n644 0:0 /root/secret.bz2\n', '');
  await exp('bzip2 -k /root/secret', 'cone', 1, '', "bzip2: Can't open input file /root/secret: Permission denied.\n");
  await exp('bzip2 -dc /root/secret.bz2', 'cone', 1, '', "bzip2: Can't open input file /root/secret.bz2: Permission denied.\n");
  await exp('bzip2 -t /root/secret.bz2', 'cone', 1, '', "bzip2: Can't open input /root/secret.bz2: Permission denied.\n");
  await exp('bzip2 -t /root/secret.bz2 && bzip2 -dc /root/secret.bz2 | sha256sum', undefined, 0, 'f6351f5ead9a700e34275480b3856ea738122a7c57bdeb744a631251c069587a  -\n', '');
  console.log("users: cone's bzip2 -k, -t and -dc round trip in its 0700 home; data.bz2 is cone's, 0644, and has bzip2 1.0.8's bytes; bzip2 -k, -dc and -t on root's files under /root are 'Permission denied', rc 1, where root's work");
}
