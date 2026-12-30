export default async function files(ctx) {
  const { run, assert, addUser } = ctx;
  await addUser({ name: 'rae' });
  for (const user of ['root', 'rae']) {
    const sh = async (cmd, what) => {
      const r = await run(['bash', '-c', cmd], { cwd: '/tmp', ...(user !== 'root' && { user }) });
      assert.equal(r.status, 0, `${user}: ${what}: ${r.stdout}${r.stderr}`);
      return r.stdout;
    };
    const times = await sh('mkdir ~/k && cd ~/k && git init -q t && cd t && echo x > f && git add f && for i in 1 2 3 4 5; do rm f && git checkout -q -- f && git ls-files --debug f | sed -n "s/^ *mtime: //p" && stat -c %.9Y f; done', 'five checkouts');
    const at = times.trim().split('\n').map((line) => line.replace(/:(\d+)$/, (_, ns) => `.${ns.padStart(9, '0')}`));
    assert.equal(at.length, 10, `${user}: ${times}`);
    for (let i = 0; i < at.length; i += 2) assert.equal(at[i], at[i + 1], `${user}: the index has the modification time of the file git wrote: ${times}`);
    const modes = await sh('cd ~/k && for u in 022 002 077; do umask $u && git init -q r$u && cd r$u && echo x > f && git add f && rm f && git checkout -q -- f && echo $u $(stat -c %a f .git/index) && cd ..; done', 'a checkout with each umask');
    assert.equal(modes, '022 644 644\n002 664 664\n077 600 600\n', `${user}: a checked-out file and .git/index follow the umask: ${modes}`);
  }
  console.log('git files: as root and rae, the index has the modification time of the file git wrote, and a checked-out file and .git/index follow umask 022, 002 and 077');
}
