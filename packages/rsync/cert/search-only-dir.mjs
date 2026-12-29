export default async function ({ run, addUser, assert }) {
  await addUser({ name: 'cone' });
  const cwd = '/home/cone';
  const prep = await run(['bash', '-c', 'rm -rf /srv/box && mkdir -p /srv/box/in && chown cone: /srv/box/in && chmod 711 /srv/box && chown root: /srv/box'], { cwd: '/' });
  assert.equal(prep.status, 0, prep.stderr);
  const sh = (script) => run(['bash', '-c', script], { cwd, user: 'cone' });
  assert.notEqual((await sh('ls /srv/box')).status, 0, "cone can't list /srv/box");
  for (const opts of ['', '--inplace', '--delete', '--delay-updates', '--backup --backup-dir=/srv/box/in/bk']) {
    const r = await sh(`rm -rf ds && mkdir -p ds/sub && echo "${opts} one" > ds/f && echo two > ds/sub/g || exit 9; rsync -a ${opts} ds/ /srv/box/in/; echo "rc=$?"; cat /srv/box/in/f /srv/box/in/sub/g`);
    assert.equal(r.stdout, `rc=0\n${opts} one\ntwo\n`, `rsync -a ${opts} into a directory below one that cone can enter but not list: ${r.stdout}${r.stderr}`);
  }
  const back = await sh('rm -rf back && rsync -a --exclude=bk /srv/box/in/ back/; echo "rc=$?"; cat back/sub/g');
  assert.equal(back.stdout, 'rc=0\ntwo\n', back.stderr);
  console.log('rsync: copies into and out of a directory below one that the user can enter but not list');
}
