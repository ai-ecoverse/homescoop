export default async function (ctx) {
  const { run, assert, addUser } = ctx;
  await addUser({ name: 'bob' });
  const root = (script) => run(['bash', '--norc', '-c', script], { cwd: '/tmp' });
  const want = "umount: /tmp/rt: Operation not permitted (not your mount point, or refused by the kernel's mount policy).\n";
  const line = /^\S+ on \/tmp\/rt type tmpfs \(/m;

  const mk = await root('mkdir -p /tmp/rt && mount -t tmpfs none /tmp/rt && echo root-tmpfs > /tmp/rt/f');
  assert.equal(mk.status, 0, `root's mount on /tmp/rt: rc=${mk.status} stderr=${mk.stderr}`);

  for (const argv of [['umount', '/tmp/rt'], ['umount', '-l', '/tmp/rt']]) {
    const r = await run(argv, { cwd: '/home/bob', user: 'bob' });
    assert.equal(r.status, 32, `bob's ${argv.join(' ')}: rc=${r.status} stderr=${r.stderr}`);
    assert.equal(r.stderr, want, `bob's ${argv.join(' ')}: ${JSON.stringify(r.stderr)}`);
    const still = await root('mount; cat /tmp/rt/f');
    assert.match(still.stdout, line, `root's /tmp/rt is gone after bob's ${argv.join(' ')}:\n${still.stdout}`);
    assert.match(still.stdout, /\nroot-tmpfs\n$/, `root's /tmp/rt/f after bob's ${argv.join(' ')}: ${still.stdout}${still.stderr}`);
  }

  const um = await run(['umount', '/tmp/rt'], { cwd: '/tmp' });
  assert.equal(um.status, 0, `root's umount /tmp/rt: rc=${um.status} stderr=${um.stderr}`);
  const after = await root('mount; ls -A /tmp/rt');
  assert.equal(after.status, 0, after.stderr);
  assert.doesNotMatch(after.stdout, line, `/tmp/rt still listed after root's umount:\n${after.stdout}`);
  assert.doesNotMatch(after.stdout, /^f$/m, `root's tmpfs file still visible after umount:\n${after.stdout}`);
  console.log("umount-eperm: bob's umount and umount -l of root's /tmp/rt are EPERM rc 32, said as a mount point that isn't his or a policy refusal; root's mount stays and root unmounts it");
}
