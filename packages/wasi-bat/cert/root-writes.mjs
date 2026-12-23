export default async function (ctx) {
  const { run, assert } = ctx;
  const { uid, gid } = await ctx.addUser({ name: 'bwuser' });
  const sh = async (script) => {
    const r = await run(['bash', '-c', script], { cwd: '/' });
    assert.equal(r.status, 0, `${script}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const wrong = [];
  let rows = 0;
  for (const user of [undefined, 'bwuser']) {
    const id = user ?? 'root';
    const top = `/bwork-${id}`;
    const cwd = `${top}/sub`;
    await sh([
      `mkdir -p ${cwd}/tmp ${cwd}/bwold-${id} /bwold-${id}`,
      `for d in /bwold-${id} ${cwd}/bwold-${id}; do for f in metadata.yaml themes.bin syntaxes.bin; do echo x > $d/$f; done; done`,
      ...(user ? [`chown -R ${uid}:${gid} ${top}`] : []),
    ].join(' && '));
    const check = async (label, args, env, places, status, want) => {
      const r = await run(['bat', ...args], { cwd, env, ...(user && { user }) });
      const there = await sh(`for p in ${places.join(' ')}; do if [ -e $p ]; then echo $p; fi; done`);
      rows++;
      if (r.status !== status || there !== want.join('\n')) {
        wrong.push(`${id}: ${label}: rc ${r.status}, there: ${there.replaceAll('\n', ' ') || 'nothing'}, want rc ${status}, there: ${want.join(' ') || 'nothing'}; ${JSON.stringify((r.stdout + r.stderr).slice(0, 300))}`);
      }
    };
    const config = [`/bwconf-${id}`, `${cwd}/bwconf-${id}`];
    await check('--generate-config-file, BAT_CONFIG_PATH=/name', ['--generate-config-file'], { BAT_CONFIG_PATH: config[0] }, config, user ? 1 : 0, user ? [] : [config[0]]);
    const cache = [`/bwcache-${id}/metadata.yaml`, `${cwd}/bwcache-${id}/metadata.yaml`];
    await check('cache --build, BAT_CACHE_PATH=/name', ['cache', '--build'], { BAT_CACHE_PATH: `/bwcache-${id}` }, cache, user ? 1 : 0, user ? [] : [cache[0]]);
    const relative = [`/tmp/bwcache-${id}/metadata.yaml`, `${cwd}/tmp/bwcache-${id}/metadata.yaml`];
    await check('cache --build, BAT_CACHE_PATH=tmp/name', ['cache', '--build'], { BAT_CACHE_PATH: `tmp/bwcache-${id}` }, relative, 0, [relative[1]]);
    const old = [`/bwold-${id}/metadata.yaml`, `${cwd}/bwold-${id}/metadata.yaml`];
    await check('cache --clear, BAT_CACHE_PATH=/name', ['cache', '--clear'], { BAT_CACHE_PATH: `/bwold-${id}` }, old, 0, user ? old : [old[1]]);
  }
  assert.equal(wrong.length, 0, `${wrong.length} of ${rows} rows wrong\n${wrong.join('\n')}`);
  console.log(`root-writes: ${rows} rows: bat writes its config and cache to /name as root, a user may not, and tmp/name is the working directory's`);
}
