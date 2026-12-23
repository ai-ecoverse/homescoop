const source = (who) => `const who: "${who}" = 1;\n`;

export default async function (ctx) {
  const { run, write, read, assert } = ctx;
  const P = '/tsnames';
  const D = `${P}/a/b`;
  const sh = async (script) => {
    const r = await run(['bash', '-c', script], { cwd: '/' });
    assert.equal(r.status, 0, `${script}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const { uid, gid } = (await ctx.addUser?.({ name: 'tsname' })) ?? {};
  const users = ctx.addUser ? [undefined, 'tsname'] : [undefined];
  for (const [path, who] of Object.entries({
    '/tsn.ts': 'root', '/tmp/tsn.ts': 'tmp', '/tsnroot.ts': 'rootonly',
    [`${P}/tsn.ts`]: 'top', [`${P}/tmp/tsn.ts`]: 'toptmp', [`${P}/a/tsn.ts`]: 'a',
    [`${D}/tsn.ts`]: 'b', [`${D}/tmp/tsn.ts`]: 'btmp', [`${D}/tsnhere.ts`]: 'bhere',
  })) await write(path, source(who));
  if (ctx.addUser) await sh(`ln -s ${D} /tsnlink`);

  const wrong = [];
  let checked = 0;
  const tsrs = async (args, { cwd, user, PWD = cwd }) => {
    const r = await run(['tsrs', '--pretty', 'false', ...args], { cwd, env: { HOME: user ? `/home/${user}` : '/root', PWD }, ...(user && { user }) });
    return { status: r.status, text: (r.stdout + r.stderr).trim() };
  };
  const expect = (what, got, want, text = '') => {
    checked++;
    if (got !== want) wrong.push(`${what}: got ${got}, want ${want} ${text.replace(/\s+/g, ' ').slice(0, 200)}`);
  };
  const shown = ({ status, text }) => /to type '"(\w+)"'/.exec(text)?.[1] ?? /error (TS\d+)/.exec(text)?.[1] ?? `rc ${status}`;

  for (const user of users) {
    for (const [cwd, up, rows] of [
      [D, '../../../', [['tsn.ts', 'b'], ['tmp/tsn.ts', 'btmp'], ['../tsn.ts', 'a'], ['../../tsn.ts', 'top'], ['tsnhere.ts', 'bhere'], ['tsnroot.ts', 'TS6053']]],
      [P, '../', [['tsn.ts', 'top'], ['tmp/tsn.ts', 'toptmp'], ['../../tsn.ts', 'root'], ['a/b/../../tsn.ts', 'top']]],
      ['/', '', [['tmp/tsn.ts', 'tmp'], ['../tsn.ts', 'root']]],
    ]) {
      for (const [path, want] of [
        ...rows,
        [`${up}tsn.ts`, 'root'],
        [`${up}tsnroot.ts`, 'rootonly'],
        ['/tsn.ts', 'root'],
        ['/tmp/tsn.ts', 'tmp'],
        ['/tsnroot.ts', 'rootonly'],
        ['/tsnhere.ts', 'TS6053'],
        ['/tmp/../tsn.ts', 'root'],
        ['/tmp/../../tsn.ts', 'root'],
        [`${D}/../tsn.ts`, 'a'],
        ...(ctx.addUser ? [['/tsnlink/tsn.ts', 'b']] : []),
      ]) {
        const r = await tsrs(['--noEmit', path], { cwd, user });
        expect(`${user ?? 'root'} in ${cwd}: tsrs --noEmit ${path}`, shown(r), want, r.text);
      }
    }
    for (const PWD of [P, '/', '/nonexistent', '']) {
      const r = await tsrs(['--noEmit', 'tsn.ts'], { cwd: D, user, PWD });
      expect(`${user ?? 'root'} in ${D}, PWD=${PWD}: tsrs --noEmit tsn.ts`, shown(r), 'b', r.text);
    }
  }

  for (const user of users) {
    const id = user ?? 'root';
    const cwd = `/tswork-${id}/a`;
    await write(`/tsw-${id}.ts`, 'export const who = "root";\n');
    await write(`${cwd}/tsw-${id}.ts`, 'export const who = "cwd";\n');
    if (user) await sh(`chown -R ${uid}:${gid} /tswork-${id}`);
    const made = async (path) => /"(\w+)"/.exec((await read(path).catch(() => null)) ?? '')?.[1] ?? 'none';
    for (const [args, file, atRoot, inCwd] of [
      [[`/tsw-${id}.ts`], `tsw-${id}.js`, 'root', 'none'],
      [['--outDir', `/tsout-${id}`, `tsw-${id}.ts`], `tsout-${id}/tsw-${id}.js`, 'cwd', 'none'],
      [['--outDir', 'tsrel', `tsw-${id}.ts`], `tsrel/tsw-${id}.js`, 'none', 'cwd'],
    ]) {
      const refused = user && atRoot !== 'none';
      const r = await tsrs(args, { cwd, user });
      expect(`${id}: tsrs ${args.join(' ')}`, `${shown(r)}, / ${await made(`/${file}`)}, cwd ${await made(`${cwd}/${file}`)}`, refused ? 'TS5033, / none, cwd none' : `rc 0, / ${atRoot}, cwd ${inCwd}`, r.text);
    }
  }

  if (ctx.addUser) {
    const project = JSON.stringify({ compilerOptions: { noEmit: true, types: [] }, files: ['tsnames/a/tsn.ts'] });
    await write(`${P}/own/tsn.ts`, source('own'));
    await write(`${P}/own/tsconfig.json`, JSON.stringify({ compilerOptions: { noEmit: true, types: [] }, files: ['tsn.ts'] }));
    try {
      await write('/tsconfig.json', project);
      for (const user of users) {
        expect(`${user ?? 'root'}: tsrs, only /tsconfig.json above ${D}`, shown(await tsrs([], { cwd: D, user })), 'a');
        expect(`${user ?? 'root'}: tsrs, the project's tsconfig.json wins over /tsconfig.json`, shown(await tsrs([], { cwd: `${P}/own`, user })), 'own');
      }
      await sh('chmod 600 /tsconfig.json');
      expect('tsname: tsrs, only a root 0600 /tsconfig.json', shown(await tsrs([], { cwd: D, user: 'tsname' })), 'TS5083');
      expect("tsname: tsrs, the project's tsconfig.json, /tsconfig.json root 0600", shown(await tsrs([], { cwd: `${P}/own`, user: 'tsname' })), 'own');
    } finally {
      await sh('rm -f /tsconfig.json');
    }
  }
  assert.equal(wrong.length, 0, `${wrong.length} of ${checked} rows wrong\n${wrong.join('\n')}`);
  console.log(`root-names: ${checked} rows: tsrs reads and writes /name in / and name in the working directory, whatever PWD says, and finds /tsconfig.json`);
}
