export default async function (ctx) {
  const { run, read, write, assert, npmName } = ctx;
  const dir = `/node_modules/${npmName}/bin/share/guide`;
  await ctx.addUser({ name: 'cone' });
  await write('/srv/other/note.txt', 'not a Blood project\n');
  const topics = (await read(`${dir}/topics.tsv`) ?? '').split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split('\t')[0]);

  for (const user of [undefined, 'cone']) {
    for (const cwd of ['/home', '/srv/other']) {
      const blood = (...args) => run(['blood', ...args], { cwd, ...(user && { user }) });
      const who = `${user ?? 'root'} in ${cwd}`;
      const list = await blood('guide', 'list');
      assert.equal(list.status, 0, `${who}: blood guide list: rc=${list.status} ${list.stdout}${list.stderr}`);
      const listed = list.stdout.split('\n').slice(1).filter(Boolean).map((l) => /^ {2}([a-z][a-z0-9-]*) +\S/.exec(l)?.[1]);
      assert.deepEqual(listed, ['overview', 'std', ...topics], `${who}: ${list.stdout}`);
      assert.ok(listed.length > 10, list.stdout);
      for (const topic of listed) {
        const r = await blood('guide', topic);
        assert.equal(r.status, 0, `${who}: blood guide ${topic}: rc=${r.status} ${r.stdout}${r.stderr}`);
        if (topics.includes(topic)) assert.equal(r.stdout, await read(`${dir}/${topic}.md`), `${who}: blood guide ${topic}`);
        else assert.ok(r.stdout.length > 1000, `${who}: blood guide ${topic}: ${r.stdout}`);
      }
      const json = await blood('guide', 'upgrading', '--json');
      assert.match(JSON.parse(json.stdout).text, /^# Upgrading Blood\n/, json.stdout);
      const unknown = await blood('guide', 'nothere');
      assert.equal(unknown.status, 2, `${unknown.stdout}${unknown.stderr}`);
    }
  }
  console.log(`guide: ${topics.length + 2} topics open, as root and as cone, from two folders`);
}
