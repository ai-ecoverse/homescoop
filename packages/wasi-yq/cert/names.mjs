export default async function (ctx) {
  const { run, write, read, assert, addUser } = ctx;
  const { uid, gid } = await addUser({ name: 'nia' });
  let checked = 0;
  for (const user of [undefined, 'nia']) {
    const W = `/names-${user ?? 'root'}`;
    for (const [dir, where] of [[W, 'outer'], [`${W}/sub`, 'inner']]) await write(`${dir}/c.yml`, `v: ${where}\n`);
    await write(`/tmp/n-${user}.yml`, 'v: tmp\n');
    if (user) assert.equal((await run(['chown', '-R', `${uid}:${gid}`, W], { cwd: '/' })).status, 0);
    const sh = async (script) => {
      checked++;
      const r = await run(['bash', '-c', script], { cwd: W, env: { HOME: '/tmp' }, ...(user && { user }) });
      return `${r.stdout}${r.stderr}`.trim();
    };
    assert.equal(await sh("env -C sub yq .v c.yml"), 'inner', 'yq reads the file in the folder it runs in');
    assert.equal(await sh("env -C sub yq -i '.v = \"new\"' c.yml"), '');
    assert.deepEqual([await read(`${W}/c.yml`), await read(`${W}/sub/c.yml`)], ['v: outer\n', 'v: new\n'], 'yq -i edits the file in the folder it runs in');
    assert.match(await sh(`yq .v /tmpn-${user}.yml`), /^Error: open \/tmpn-\w+\.yml: No such file or directory$/);
  }
  console.log(`names: ${checked} runs as root and as a user: yq reads and edits a file by its relative name in the folder it runs in`);
}
