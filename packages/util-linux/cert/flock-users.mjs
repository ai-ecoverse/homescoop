export default async function (ctx) {
  const { run, assert, addUser } = ctx;
  const cone = await addUser({ name: 'cone' });
  const root = undefined;
  const as = (user, argv) => run(argv, { cwd: '/tmp/fu', ...(user && { user }) });
  const sh = (user, script) => as(user, ['bash', '-c', script]);
  const setup = await run(['bash', '-c', [
    'rm -rf /tmp/fu && mkdir -p /tmp/fu/sync && chmod 755 /tmp/fu && chmod 1777 /tmp/fu/sync',
    'printf "public\\n" > /tmp/fu/pub && chmod 644 /tmp/fu/pub',
    'printf "secret\\n" > /tmp/fu/sec && chmod 600 /tmp/fu/sec',
  ].join(' && ')], { cwd: '/tmp' });
  assert.equal(setup.status, 0, `setup: ${setup.stderr}`);
  const before = await as(root, ['stat', '-c', '%a %U %s', 'pub', 'sec']);
  assert.equal(before.stdout, '644 root 7\n600 root 7\n');

  const id = await as('cone', ['id', '-u']);
  assert.equal(id.stdout, `${cone.uid}\n`);

  const pub = await as('cone', ['flock', '-n', 'pub', 'cat', 'pub']);
  assert.equal(pub.status, 0, `cone: flock -n on root's 0644 file: rc ${pub.status} ${pub.stderr}`);
  assert.equal(pub.stdout, 'public\n');
  const fdRead = await sh('cone', '( flock -n 9 || exit 1; echo "locked read-only" ) 9<pub; echo "rc $?"');
  assert.equal(fdRead.status, 0, fdRead.stderr);
  assert.equal(fdRead.stdout, 'locked read-only\nrc 0\n', `cone: ( flock -n 9 … ) 9<pub: ${JSON.stringify(fdRead.stdout)}`);
  const fdWrite = await sh('cone', '( flock -n 9 || exit 1; echo "locked for writing" ) 9>pub; echo "rc $?"');
  assert.equal(fdWrite.stdout, 'rc 1\n', `cone: ( flock -n 9 … ) 9>pub: ${JSON.stringify(fdWrite.stdout)}`);
  assert.match(fdWrite.stderr, /pub: Permission denied/);
  const after = await as(root, ['stat', '-c', '%a %U %s', 'pub']);
  assert.equal(after.stdout, '644 root 7\n', "cone's lock leaves root's 0644 file as it was");

  const sec = await as('cone', ['flock', '-n', 'sec', '-c', 'echo ran']);
  assert.equal(sec.status, 66, `cone: flock on root's 0600 file: rc ${sec.status}`);
  assert.equal(sec.stdout, '', 'the command does not run');
  assert.equal(sec.stderr, 'flock: cannot open lock file sec: Permission denied\n');
  const create = await as('cone', ['flock', '-n', 'new.lock', 'true']);
  assert.equal(create.status, 66, `cone: a new lock file in root's 0755 directory: rc ${create.status}`);
  assert.equal(create.stderr, 'flock: cannot open lock file new.lock: Permission denied\n');
  const rootSec = await as(root, ['flock', '-n', 'sec', 'cat', 'sec']);
  assert.equal(rootSec.status, 0, rootSec.stderr);
  assert.equal(rootSec.stdout, 'secret\n');

  let n = 0;
  const hold = async (user, mode) => {
    const tag = `sync/${++n}`;
    const holder = as(user, ['flock', mode, 'pub', 'bash', '-c', `: > ${tag}.held; for i in $(seq 200); do [ -e ${tag}.go ] && exit 0; sleep 0.05; done; exit 9`]);
    const ready = await sh(root, `for i in $(seq 200); do [ -e ${tag}.held ] && exit 0; sleep 0.05; done; exit 1`);
    assert.equal(ready.status, 0, `${user ?? 'root'} flock ${mode} pub did not take the lock`);
    return async () => {
      await as(root, ['touch', `${tag}.go`]);
      const done = await holder;
      assert.equal(done.status, 0, `${user ?? 'root'} flock ${mode} pub holder: rc ${done.status} ${done.stderr}`);
    };
  };
  const rows = [];
  for (const [holder, mode, other] of [[root, '-x', 'cone'], [root, '-s', 'cone'], ['cone', '-x', root], ['cone', '-s', root]]) {
    const release = await hold(holder, mode);
    const s = await as(other, ['flock', '-n', '-s', 'pub', 'true']);
    const x = await as(other, ['flock', '-n', '-x', 'pub', 'true']);
    await release();
    rows.push(`${holder ?? 'root'} ${mode}: ${other ?? 'root'} -s ${s.status} -x ${x.status}`);
  }
  assert.deepEqual(rows, [
    'root -x: cone -s 1 -x 1',
    'root -s: cone -s 0 -x 1',
    'cone -x: root -s 1 -x 1',
    'cone -s: root -s 0 -x 1',
  ], 'a lock held by another user conflicts as it would for the same user');
  const free = await as('cone', ['flock', '-n', '-x', 'pub', 'true']);
  assert.equal(free.status, 0, 'free once the holders end');

  for (const opt of [['-F'], []]) {
    const label = `cone: flock ${opt.join(' ')}`.trim();
    const who = await as('cone', ['flock', ...opt, 'sync/f.lock', 'id', '-u']);
    assert.equal(who.status, 0, `${label} id -u: ${who.stderr}`);
    assert.equal(who.stdout, `${cone.uid}\n`, `${label} id -u runs as cone`);
    const cat = await as('cone', ['flock', ...opt, 'sync/f.lock', 'cat', 'sec']);
    assert.equal(cat.status, 1, `${label} cat root's 0600 file: rc ${cat.status}`);
    assert.equal(cat.stdout, '');
    assert.equal(cat.stderr, 'cat: sec: Permission denied\n');
    const rev = await sh('cone', `echo abc | flock ${opt.join(' ')} sync/f.lock rev`);
    assert.equal(rev.stdout, 'cba\n', `${label}: stdin reaches the command`);
  }
  const rootF = await as(root, ['flock', '-F', 'sync/f.lock', 'cat', 'sec']);
  assert.equal(rootF.stdout, 'secret\n', 'root: flock -F cat sec');
  const owner = await as(root, ['stat', '-c', '%U', 'sync/f.lock']);
  assert.equal(owner.stdout, 'cone\n', 'the lock file cone created is its own');

  console.log(`flock-users: cone (uid ${cone.uid}) locks root's 0644 file read-only, gets rc 66 on root's 0600 file and in root's 0755 directory; -s/-x conflicts hold across root and cone both ways; flock and flock -F run the command as cone with stdin`);
}
