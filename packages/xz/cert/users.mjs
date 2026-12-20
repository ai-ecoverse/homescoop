export default async function (ctx) {
  const { run, assert, addUser } = ctx;
  await addUser({ name: 'alice' });
  await addUser({ name: 'bob' });
  const sh = (script, user) => run(['bash', '--norc', '-c', script], { cwd: '/tmp', ...(user && { user }) });
  const ok = async (script, user) => {
    const r = await sh(script, user);
    assert.equal(r.status, 0, `${user ?? 'root'}: ${script}: rc=${r.status} ${r.stdout}${r.stderr}`);
    assert.equal(r.stderr, '', `${user ?? 'root'}: ${script}: ${r.stderr}`);
    return r.stdout.trim().split('\n');
  };
  const fails = async (script, user, status, stderr, stdout = '') => {
    const r = await sh(script, user);
    assert.equal(r.status, status, `${user}: ${script}: rc=${r.status} ${r.stdout}${r.stderr}`);
    assert.equal(r.stderr, stderr, `${user}: ${script}`);
    assert.equal(r.stdout, stdout, `${user}: ${script}: stdout`);
  };

  assert.deepEqual(await ok([
    'cd ~ && rm -f a.txt.xz b.txt.xz',
    "printf 'alpha\\nbeta\\n' > a.txt && printf 'alpha\\ngamma\\n' > b.txt",
    'xz -k a.txt && xz b.txt && xzcat a.txt.xz && xz -t a.txt.xz',
    'stat -c "%a %U %n" a.txt a.txt.xz b.txt.xz',
  ].join(' && '), 'alice'), ['alpha', 'beta', '644 alice a.txt', '644 alice a.txt.xz', '644 alice b.txt.xz'], 'alice in her home: xz -k, xzcat and xz -t, and the .xz is hers');
  assert.deepEqual(await ok('cd ~ && xzgrep beta a.txt.xz && xzless b.txt.xz && { xzdiff a.txt.xz b.txt.xz; echo "rc=$?"; }', 'alice'), ['beta', 'alpha', 'gamma', '2c2', '< beta', '---', '> gamma', 'rc=1'], 'alice in her home: xzgrep, xzless and xzdiff (its mktemp in /tmp)');

  await fails('xz -d ~alice/a.txt.xz', 'bob', 1, 'xz: /home/alice/a.txt.xz: Permission denied\n');
  await fails('xz -c ~alice/a.txt', 'bob', 1, 'xz: /home/alice/a.txt: Permission denied\n');
  await fails('xzcat ~alice/a.txt.xz', 'bob', 1, 'xzcat: /home/alice/a.txt.xz: Permission denied\n');

  await ok([
    'rm -rf /tmp/xzs && mkdir -m 755 /tmp/xzs && cd /tmp/xzs',
    "printf 'pub\\n' > pub && cp pub pub2 && cp pub pub3 && printf 'priv\\n' > priv && chmod 600 priv",
    'xz -k pub priv && xz pub2',
  ].join(' && '), 'alice');
  await fails('xz -c /tmp/xzs/priv', 'bob', 1, 'xz: /tmp/xzs/priv: Permission denied\n');
  await fails('xz -d /tmp/xzs/priv.xz', 'bob', 1, 'xz: /tmp/xzs/priv.xz: Permission denied\n');
  await fails('xz -d /tmp/xzs/pub2.xz', 'bob', 1, 'xz: /tmp/xzs/pub2: Permission denied\n');
  await fails('xz /tmp/xzs/pub3', 'bob', 1, 'xz: /tmp/xzs/pub3.xz: Permission denied\n');
  await fails('xzgrep priv /tmp/xzs/priv.xz', 'bob', 2, 'xz: /tmp/xzs/priv.xz: Permission denied\n');
  assert.deepEqual(await ok('xz -dc /tmp/xzs/pub.xz && cd /tmp/xzs && stat -c "%a %U %n" *', 'bob'), [
    'pub',
    '600 alice priv',
    '600 alice priv.xz',
    '644 alice pub',
    '644 alice pub.xz',
    '644 alice pub2.xz',
    '644 alice pub3',
  ], "bob reads alice's 0644 .xz but nothing of hers changed; xz -k gave priv.xz priv's 0600");

  await ok("rm -f /tmp/xr /tmp/xr.xz /tmp/xq /tmp/xq.xz && printf 'root\\n' > /tmp/xr && printf 'rootq\\n' > /tmp/xq && xz -k /tmp/xr");
  assert.deepEqual(await ok('xz -dc /tmp/xr.xz && xz -t /tmp/xr.xz', 'alice'), ['root'], "alice decompresses root's 0644 .xz to stdout and tests it");
  await fails('xz -d -k -f /tmp/xr.xz', 'alice', 1, 'xz: /tmp/xr: Cannot remove: Operation not permitted\n');
  await fails('xz /tmp/xq', 'alice', 2, 'xz: /tmp/xq.xz: Cannot set the file group: Operation not permitted\nxz: /tmp/xq: Cannot remove: Operation not permitted\n');
  assert.deepEqual(await ok('cat /tmp/xr /tmp/xq && xzcat /tmp/xq.xz && stat -c "%a %U %n" /tmp/xr /tmp/xq /tmp/xq.xz', 'alice'), [
    'root',
    'rootq',
    'rootq',
    '644 root /tmp/xr',
    '644 root /tmp/xq',
    '644 alice /tmp/xq.xz',
  ], "in sticky /tmp, xz -f can't replace root's file and xz can't remove root's original: both stay root's and intact");
  console.log("users: alice's xz -k, xzcat, xz -t, xzgrep, xzless and xzdiff in her home; bob gets 'Permission denied' (rc 1, xzgrep rc 2) on alice's 0700 home, her 0600 files and her 0755 dir; in sticky /tmp alice's xz -d -k -f over root's file is 'Cannot remove' (rc 1) and xz of root's file keeps it (rc 2)");
}
