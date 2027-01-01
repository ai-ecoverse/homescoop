export default async function (ctx) {
  const { run, write, read, assert, addUser } = ctx;
  const { uid, gid } = await addUser({ name: 'nia' });
  let checked = 0;
  for (const user of [undefined, 'nia']) {
    const W = `/names-${user ?? 'root'}`;
    for (const [dir, where] of [[W, 'outer'], [`${W}/sub`, 'inner']]) {
      await write(`${dir}/tsconfig.json`, '{"compilerOptions":{"outDir":"dist","rootDir":".","types":[]},"files":["ok.ts"]}');
      await write(`${dir}/ok.ts`, `export const where = '${where}';\n`);
      await write(`${dir}/bad.ts`, `declare const ${where}: { ${where}: 1 };\nexport const bad: number = ${where};\n`);
    }
    await write(`/tmp/n-${user}.ts`, 'export const tmp = 1;\n');
    if (user) assert.equal((await run(['chown', '-R', `${uid}:${gid}`, W], { cwd: '/' })).status, 0);
    const sh = async (script) => {
      checked++;
      const r = await run(['bash', '-c', script], { cwd: W, env: { HOME: '/tmp' }, ...(user && { user }) });
      return `${r.stdout}${r.stderr}`.trim();
    };
    const said = await sh('env -C sub tsc --ignoreConfig --noEmit bad.ts');
    assert.match(said, /'\{ inner: 1; \}' is not assignable/, `tsc reads the file in the folder it runs in: ${said}`);
    assert.equal(await sh('env -C sub tsc -p .'), '');
    assert.equal(await read(`${W}/dist/ok.js`), null, 'nothing is written one folder up');
    assert.match((await read(`${W}/sub/dist/ok.js`)) ?? '', /'inner'/);
    assert.match(await sh(`tsc --ignoreConfig --noEmit /tmpn-${user}.ts`), /TS6053: File '\/tmpn-\w+\.ts' not found/);
  }
  console.log(`names: ${checked} runs as root and as a user: tsc reads files and projects by their relative names in the folder it runs in and writes there`);
}
