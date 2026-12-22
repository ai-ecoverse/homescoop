export default async function (ctx) {
  const { run, assert, addUser } = ctx;
  await addUser({ name: 'bob' });
  const root = (script) => run(['bash', '--norc', '-c', script], { cwd: '/tmp' });
  const asBob = (argv) => run(argv, { cwd: '/home/bob', user: 'bob' });
  const eperm = (dir) => `mount: ${dir}: Operation not permitted (not your mount point, or refused by the kernel's mount policy).\n`;

  const seed = await root('rm -rf /tmp/r700 && mkdir /tmp/r700 && echo root-data > /tmp/r700/f && chmod 0600 /tmp/r700/f && chmod 0700 /tmp/r700');
  assert.equal(seed.status, 0, `root's /tmp/r700: ${seed.stderr}`);
  const snapshot = "stat -c '%a %u %g %n' /etc /tmp/r700 /tmp/r700/f && ls -lnA /etc /tmp/r700 && cat /tmp/r700/f";
  const before = await root(snapshot);
  assert.equal(before.status, 0, `root's snapshot: ${before.stderr}`);
  assert.match(before.stdout, /^755 0 0 \/etc\n700 0 0 \/tmp\/r700\n600 0 0 \/tmp\/r700\/f\n/, before.stdout);
  assert.match(before.stdout, /^root-data\n$/m, before.stdout);

  for (const dir of ['/etc', '/tmp/r700']) {
    const r = await asBob(['mount', '-t', 'tmpfs', 'none', dir]);
    assert.equal(r.status, 32, `bob's mount over ${dir}: rc=${r.status} stderr=${r.stderr}`);
    assert.equal(r.stderr, eperm(dir), `bob's mount over ${dir}: ${JSON.stringify(r.stderr)}`);
  }

  const after = await root(snapshot);
  assert.equal(after.stdout, before.stdout, `root's /etc and /tmp/r700 changed after bob's mounts:\n${before.stdout}---\n${after.stdout}${after.stderr}`);
  const table = await run(['mount']);
  assert.equal(table.status, 0, table.stderr);
  assert.doesNotMatch(table.stdout, / on \/(etc|tmp\/r700) /, `bob's refused mount is listed:\n${table.stdout}`);

  const id = await asBob(['id', '-u']);
  assert.equal(id.status, 0, id.stderr);
  const uid = id.stdout.trim();
  assert.match(uid, /^[1-9][0-9]*$/, `bob's uid: ${id.stdout}`);

  const prep = await asBob(['bash', '--norc', '-c', 'mkdir -p /home/bob/n && echo under > /home/bob/n/keep']);
  assert.equal(prep.status, 0, `bob's /home/bob/n: ${prep.stderr}`);
  const own = await asBob(['mount', '-t', 'tmpfs', 'none', '/home/bob/n']);
  assert.equal(own.status, 0, `bob's mount on /home/bob/n: rc=${own.status} stderr=${own.stderr}`);
  assert.equal(own.stderr, '', `bob's mount on /home/bob/n: ${own.stderr}`);
  const use = await asBob(['bash', '--norc', '-c', "ls -A /home/bob/n; echo bob-tmpfs > /home/bob/n/f && cat /home/bob/n/f && stat -c '%u %n' /home/bob/n/f"]);
  assert.equal(use.stdout, `bob-tmpfs\n${uid} /home/bob/n/f\n`, `bob's tmpfs on /home/bob/n: ${use.stdout}${use.stderr}`);
  const listed = await asBob(['mount']);
  assert.equal(listed.status, 0, listed.stderr);
  assert.match(listed.stdout, new RegExp(`^\\S+ on /home/bob/n type tmpfs \\([^)]*\\buid=${uid}\\b[^)]*\\)$`, 'm'), `bob's mount, with his uid:\n${listed.stdout}`);

  const un = await asBob(['umount', '/home/bob/n']);
  assert.equal(un.status, 0, `bob's umount /home/bob/n: rc=${un.status} stderr=${un.stderr}`);
  const back = await asBob(['bash', '--norc', '-c', 'ls -A /home/bob/n; cat /home/bob/n/keep']);
  assert.equal(back.stdout, 'keep\nunder\n', `/home/bob/n after bob's umount: ${back.stdout}${back.stderr}`);
  const gone = await run(['mount']);
  assert.doesNotMatch(gone.stdout, / on \/home\/bob\/n /, `bob's tmpfs still listed:\n${gone.stdout}`);

  const clean = await root('rm -rf /tmp/r700');
  assert.equal(clean.status, 0, clean.stderr);
  console.log("nonroot: bob mounts a tmpfs on his own /home/bob/n and unmounts it; over /etc and root's 0700 /tmp/r700 he gets EPERM rc 32 and root's files stay as they were");
}
