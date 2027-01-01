export default async function (ctx) {
  const { run, write, read, assert, addUser } = ctx;
  const { uid, gid } = await addUser({ name: 'nia' });
  let checked = 0;
  for (const user of [undefined, 'nia']) {
    const W = `/names-${user ?? 'root'}`;
    for (const [dir, where] of [[W, 'outer'], [`${W}/sub`, 'inner']]) {
      await write(`${dir}/a.ts`, `import { where } from './b';\nconsole.log(where);\n`);
      await write(`${dir}/b.ts`, `export const where: string = '${where}';\n`);
    }
    await write(`/tmp/n-${user}.ts`, 'export const tmp = 1;\n');
    if (user) assert.equal((await run(['chown', '-R', `${uid}:${gid}`, W], { cwd: '/' })).status, 0);
    const sh = async (script) => {
      checked++;
      const r = await run(['bash', '-c', script], { cwd: W, env: { HOME: '/tmp' }, ...(user && { user }) });
      return `${r.stdout}${r.stderr}`.trim();
    };
    await sh('env -C sub esbuild a.ts --bundle --outfile=o.js');
    assert.equal(await read(`${W}/o.js`), null, 'nothing is written one folder up');
    assert.match((await read(`${W}/sub/o.js`)) ?? '', /"inner"/);
    assert.match(await sh('env -C sub esbuild a.ts --bundle'), /"inner"/);
    assert.match(await sh(`esbuild /tmpn-${user}.ts`), /Could not resolve "\/tmpn-\w+\.ts"/);
  }
  console.log(`names: ${checked} runs as root and as a user: esbuild bundles files by their relative names in the folder it runs in and writes there`);
}
