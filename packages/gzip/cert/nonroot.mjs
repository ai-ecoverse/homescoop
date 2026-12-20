export default async function (ctx) {
  const { run, assert, addUser } = ctx;
  await addUser({ name: 'alice' });
  await addUser({ name: 'bob' });
  const sh = (script, user) => run(['bash', '-c', script], { cwd: '/tmp', ...(user && { user }) });
  const ok = async (script, user) => {
    const r = await sh(script, user);
    assert.equal(r.status, 0, `${user ?? 'root'}: ${script}: rc=${r.status} ${r.stdout}${r.stderr}`);
    assert.equal(r.stderr, '', `${user ?? 'root'}: ${script}: ${r.stderr}`);
    return r.stdout.trim().split('\n');
  };
  const refused = async (script, user, stderr) => {
    const r = await sh(script, user);
    assert.equal(r.status, 1, `${user}: ${script}: rc=${r.status} ${r.stdout}${r.stderr}`);
    assert.equal(r.stdout, '', `${user}: ${script}: nothing on stdout`);
    assert.equal(r.stderr, stderr, `${user}: ${script}`);
  };

  assert.deepEqual(await ok([
    'cd ~ && rm -rf gz && mkdir gz && cd gz',
    'printf data > a && head -c 300000 /dev/urandom > big && touch -d @1577930645 a big && md5sum a big > ../sums',
    'gzip -k a big && stat -c "%Y %U %n" a.gz big.gz',
    'rm a big && touch -d @1609455600 a.gz && gunzip a.gz big.gz && stat -c "%Y %U %n" a big',
    'ls && md5sum -c ../sums',
  ].join(' && '), 'alice'), [
    '1577930645 alice a.gz',
    '1577930645 alice big.gz',
    '1609455600 alice a',
    '1577930645 alice big',
    'a',
    'big',
    'a: OK',
    'big: OK',
  ], "alice in her home: gzip -k gives the .gz the input's mtime and alice as owner, gunzip the .gz's mtime, and the round trip is byte for byte");

  await ok('rm -f /tmp/gzr && printf secret > /tmp/gzr && chmod 600 /tmp/gzr');
  await refused('gzip -c /tmp/gzr', 'alice', 'gzip: /tmp/gzr: Permission denied\n');

  await ok('rm -rf /tmp/gza && mkdir -m 755 /tmp/gza && cd /tmp/gza && printf pub > pub && printf priv > priv && chmod 600 priv && cp pub pub2 && gzip pub2 && touch -d @1577930645 pub', 'alice');
  await refused('gzip -c /tmp/gza/priv', 'bob', 'gzip: /tmp/gza/priv: Permission denied\n');
  await refused('gzip /tmp/gza/pub', 'bob', '\ngzip: /tmp/gza/pub.gz: Permission denied\n');
  await refused('gunzip /tmp/gza/pub2.gz', 'bob', '\ngunzip: /tmp/gza/pub2: Permission denied\n');
  assert.deepEqual(await ok('gzip -c /tmp/gza/pub | gunzip && echo && cd /tmp/gza && stat -c "%a %U %n" *', 'bob'), [
    'pub',
    '600 alice priv',
    '644 alice pub',
    '644 alice pub2.gz',
  ], "bob can read alice's 0644 file but can't write in her 0755 dir; nothing of hers changed");

  assert.deepEqual(await ok('cd /tmp/gza && gzip -k pub && stat -c "%Y %U %n" pub.gz'), ['1577930645 alice pub.gz'], "root's gzip -k of alice's file gives the .gz alice as owner and the input's mtime");
  console.log("nonroot: alice's gzip -k / gunzip keep the mtime and owner; alice can't read root's 0600 file, bob can't read alice's 0600 file or write in her dir (rc 1, Permission denied); root's gzip -k keeps alice as owner");
}
