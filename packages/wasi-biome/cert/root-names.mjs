const raw = (who) => `{"who":"${who}"  }`;
const done = (who) => `{ "who": "${who}" }`;
const config = (indentWidth, rest = {}) => JSON.stringify({ formatter: { indentStyle: 'space', indentWidth }, ...rest });

export default async function (ctx) {
  const { run, write, read, assert } = ctx;
  const P = '/bionames';
  const D = `${P}/a/b`;
  const sh = async (script) => {
    const r = await run(['bash', '-c', script], { cwd: '/' });
    assert.equal(r.status, 0, `${script}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const { uid, gid } = (await ctx.addUser?.({ name: 'bioname' })) ?? {};
  const users = ctx.addUser ? [undefined, 'bioname'] : [undefined];
  const rights = (script) => ctx.addUser && sh(script);
  for (const [path, who] of Object.entries({
    '/bion.json': 'root', '/tmp/bion.json': 'tmp', '/bionroot.json': 'rootonly', '/bionsecret.json': 'secret', '/bionlocked/in.json': 'locked',
    [`${P}/bion.json`]: 'top', [`${P}/tmp/bion.json`]: 'toptmp', [`${P}/a/bion.json`]: 'a',
    [`${D}/bion.json`]: 'b', [`${D}/tmp/bion.json`]: 'btmp', [`${D}/bionhere.json`]: 'bhere', [`${D}/bionsecret.json`]: 'bopen',
  })) await write(path, raw(who));
  await rights(`chmod 600 /bionsecret.json && chmod 700 /bionlocked && ln -s ${D} /bionlink`);

  const wrong = [];
  let checked = 0;
  const biome = async (args, { cwd, user }) => {
    const r = await run(['biome', ...args], { cwd, env: { HOME: user ? `/home/${user}` : '/root', NO_COLOR: '1' }, ...(user && { user }) });
    return { status: r.status, text: r.stdout + r.stderr };
  };
  const expect = (what, got, want, text = '') => {
    checked++;
    if (got !== want) wrong.push(`${what}: got ${got}, want ${want} ${text.replace(/[^\x20-\x7e]+/g, ' ').slice(0, 200)}`);
  };
  const shown = ({ text }) => /"who":"(\w+)"/.exec(text)?.[1] ?? `errno ${/\(os error (\d+)\)/.exec(text)?.[1]}`;

  for (const user of users) {
    const mine = (who) => (user ? 'errno 2' : who);
    for (const [cwd, up, rows] of [
      [D, '../../../', [['bion.json', 'b'], ['tmp/bion.json', 'btmp'], ['../bion.json', 'a'], ['../../bion.json', 'top'], ['bionhere.json', 'bhere'], ['bionsecret.json', 'bopen'], ['bionroot.json', 'errno 44']]],
      [P, '../', [['bion.json', 'top'], ['tmp/bion.json', 'toptmp'], ['../../bion.json', 'root'], ['a/b/../../bion.json', 'top']]],
      ['/', '', [['tmp/bion.json', 'tmp'], ['../bion.json', 'root']]],
    ]) {
      for (const [path, want] of [
        ...rows,
        [`${up}bion.json`, 'root'],
        [`${up}bionroot.json`, 'rootonly'],
        [`${up}bionsecret.json`, mine('secret')],
        ['/bion.json', 'root'],
        ['/tmp/bion.json', 'tmp'],
        ['/bionroot.json', 'rootonly'],
        ['/bionhere.json', 'errno 44'],
        ['/bionsecret.json', mine('secret')],
        ['/bionlocked/in.json', mine('locked')],
        ['/tmp/../bion.json', 'root'],
        ['/tmp/../../bion.json', 'root'],
        [`${D}/../bion.json`, 'a'],
        ...(ctx.addUser ? [['/bionlink/bion.json', 'b']] : []),
      ]) {
        const r = await biome(['format', path], { cwd, user });
        expect(`${user ?? 'root'} in ${cwd}: biome format ${path}`, shown(r), want, r.text);
      }
    }
  }

  for (const user of users) {
    const id = user ?? 'root';
    const cwd = `/biowork-${id}/a`;
    const name = `biow-${id}.json`;
    const both = async () => `/ ${(await read(`/${name}`)).trim()}, cwd ${(await read(`${cwd}/${name}`)).trim()}`;
    for (const [path, atRoot, inCwd, status] of [
      [`/${name}`, user ? raw('root') : done('root'), raw('cwd'), user ? 1 : 0],
      [`../../${name}`, user ? raw('root') : done('root'), raw('cwd'), user ? 1 : 0],
      [name, raw('root'), done('cwd'), 0],
    ]) {
      await write(`/${name}`, raw('root'));
      await write(`${cwd}/${name}`, raw('cwd'));
      if (user) await sh(`chown -R ${uid}:${gid} /biowork-${id}`);
      const r = await biome(['format', '--write', path], { cwd, user });
      expect(`${id}: biome format --write ${path}`, `rc ${r.status}, ${await both()}`, `rc ${status}, / ${atRoot}, cwd ${inCwd}`, r.text);
    }
  }

  const js = 'function f() {\nreturn 1;\n}\n';
  const printed = async (cwd, args, user) => {
    const name = `${cwd}/x.js`;
    await write(name, js);
    if (user) await sh(`chown ${uid}:${gid} ${name}`);
    const r = await biome(['format', '--write', ...args, 'x.js'], { cwd, user });
    return [`rc ${r.status}, ${(await read(name)).split('\n')[1].replace('return 1;', '')}|`, r.text];
  };
  const indented = (n) => `rc 0, ${' '.repeat(n)}|`;
  await write(`${P}/own/biome.json`, config(6));
  await write('/biocfg.json', config(5));
  await write(`${D}/biocfg.json`, config(7));
  await write(`${P}/none/.keep`, '');
  await rights(`chown ${uid}:${gid} ${P}/own ${P}/none ${D}`);
  try {
    for (const user of users) {
      const id = user ?? 'root';
      expect(`${id}: --config-path=/biocfg.json`, ...(([got, text]) => [got, indented(5), text])(await printed(D, ['--config-path=/biocfg.json'], user)));
      expect(`${id}: --config-path=biocfg.json`, ...(([got, text]) => [got, indented(7), text])(await printed(D, ['--config-path=biocfg.json'], user)));
    }
    await write('/biome.json', config(3));
    for (const user of users) {
      const id = user ?? 'root';
      expect(`${id}: only /biome.json above ${P}/none`, ...(([got, text]) => [got, indented(3), text])(await printed(`${P}/none`, [], user)));
      expect(`${id}: the project's biome.json wins over /biome.json`, ...(([got, text]) => [got, indented(6), text])(await printed(`${P}/own`, [], user)));
    }
    if (ctx.addUser) {
      await sh('chmod 600 /biome.json');
      expect("bioname: the project's biome.json, /biome.json root 0600", ...(([got, text]) => [got, indented(6), text])(await printed(`${P}/own`, [], 'bioname')));
      expect('bioname: no biome.json but a root 0600 /biome.json', ...(([got, text]) => [got, 'rc 0, \t|', text])(await printed(`${P}/none`, [], 'bioname')));
    }
  } finally {
    await rights('rm -f /biome.json');
  }
  assert.equal(wrong.length, 0, `${wrong.length} of ${checked} rows wrong\n${wrong.join('\n')}`);
  console.log(`root-names: ${checked} rows: biome reads, formats and rewrites /name in / and name in the working directory, and finds /biome.json`);
}
