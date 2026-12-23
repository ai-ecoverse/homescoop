const RULE = 'h1 { background: linear-gradient(90deg, #7c3aed, #ec4899); -webkit-background-clip: text; background-clip: text; color: transparent; }';
const LINES = ['root', 'tmp', 'rootonly', 'secret', 'locked', 'top', 'toptmp', 'a', 'b', 'btmp', 'bhere', 'bopen'];
const sheet = (who) => `${'\n'.repeat(LINES.indexOf(who))}${RULE}\n`;
const page = (title) => `<!doctype html>\n<html><head><style>\n${RULE}\n</style></head>\n<body><h1>Ship faster</h1><p>${title}</p></body></html>\n`;

export default async function (ctx) {
  const { run, write, read, assert } = ctx;
  const P = '/impnames';
  const D = `${P}/a/b`;
  const sh = async (script) => {
    const r = await run(['bash', '-c', script], { cwd: '/' });
    assert.equal(r.status, 0, `${script}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const { uid, gid } = await ctx.addUser({ name: 'impname' });
  for (const [path, who] of Object.entries({
    '/impn.css': 'root', '/tmp/impn.css': 'tmp', '/impnroot.css': 'rootonly', '/impnsecret.css': 'secret', '/impnlocked/in.css': 'locked',
    [`${P}/impn.css`]: 'top', [`${P}/tmp/impn.css`]: 'toptmp', [`${P}/a/impn.css`]: 'a',
    [`${D}/impn.css`]: 'b', [`${D}/tmp/impn.css`]: 'btmp', [`${D}/impnhere.css`]: 'bhere', [`${D}/impnsecret.css`]: 'bopen',
  })) await write(path, sheet(who));
  await sh(`chmod 600 /impnsecret.css && chmod 700 /impnlocked && ln -s ${D} /impnlink`);

  const wrong = [];
  let checked = 0;
  const imp = async (args, { cwd, user, env = {} }) => {
    const r = await run(['impeccable', ...args], { cwd, env: { HOME: user ? `/home/${user}` : '/root', IMPECCABLE_NO_UPDATE_CHECK: '1', IMPECCABLE_NO_TELEMETRY: '1', ...env }, ...(user && { user }) });
    return { status: r.status, text: r.stdout + r.stderr };
  };
  const expect = (what, got, want, text = '') => {
    checked++;
    if (got !== want) wrong.push(`${what}: got ${got}, want ${want} ${text.replace(/\s+/g, ' ').slice(0, 200)}`);
  };
  const shown = ({ status, text }) => LINES[Number(/"line": (\d+)/.exec(text)?.[1] ?? NaN) - 1] ?? /EACCES|cannot access/.exec(text)?.[0] ?? `rc ${status}`;

  for (const user of [undefined, 'impname']) {
    const mine = (who) => (user ? 'EACCES' : who);
    for (const [cwd, up, rows] of [
      [D, '../../../', [['impn.css', 'b'], ['tmp/impn.css', 'btmp'], ['../impn.css', 'a'], ['../../impn.css', 'top'], ['impnhere.css', 'bhere'], ['impnsecret.css', 'bopen'], ['impnroot.css', 'cannot access']]],
      [P, '../', [['impn.css', 'top'], ['tmp/impn.css', 'toptmp'], ['../../impn.css', 'root'], ['a/b/../../impn.css', 'top']]],
      ['/', '', [['tmp/impn.css', 'tmp'], ['../impn.css', 'root']]],
    ]) {
      for (const [path, want] of [
        ...rows,
        [`${up}impn.css`, 'root'],
        [`${up}impnroot.css`, 'rootonly'],
        [`${up}impnsecret.css`, mine('secret')],
        ['/impn.css', 'root'],
        ['/tmp/impn.css', 'tmp'],
        ['/impnroot.css', 'rootonly'],
        ['/impnhere.css', 'cannot access'],
        ['/impnsecret.css', mine('secret')],
        ['/tmp/../impn.css', 'root'],
        ['/tmp/../../impn.css', 'root'],
        [`${D}/../impn.css`, 'a'],
        ['/impnlink/impn.css', 'b'],
      ]) {
        const r = await imp(['detect', '--json', path], { cwd, user });
        expect(`${user ?? 'root'} in ${cwd}: detect --json ${path}`, shown(r), want, r.text);
      }
      const locked = await imp(['detect', '--json', '/impnlocked/in.css'], { cwd, user });
      expect(`${user ?? 'root'} in ${cwd}: detect --json /impnlocked/in.css`, shown(locked), user ? 'cannot access' : 'locked', locked.text);
    }
  }

  for (const user of [undefined, 'impname']) {
    const id = user ?? 'root';
    const cwd = `/impwork-${id}/a`;
    const name = `impw-${id}.html`;
    const state = async (path) => ((await read(path)) === null ? 'none' : (await read(path)).includes('background-clip') ? 'as it was' : 'fixed');
    for (const [path, atRoot, inCwd] of [[`/${name}`, 'fixed', 'as it was'], [`../../${name}`, 'fixed', 'as it was'], [name, 'as it was', 'fixed']]) {
      await write(`/${name}`, page('root'));
      await write(`${cwd}/${name}`, page('cwd'));
      if (user) await sh(`chown -R ${uid}:${gid} /impwork-${id}`);
      const r = await imp(['detect', '--fix', '--write', path], { cwd, user });
      const refused = user && atRoot === 'fixed';
      expect(`${id}: detect --fix --write ${path}`, `/ ${await state(`/${name}`)}, cwd ${await state(`${cwd}/${name}`)}`, refused ? '/ as it was, cwd as it was' : `/ ${atRoot}, cwd ${inCwd}`, r.text);
    }
    for (const [out, base] of [[`/impi-${id}.png`, '/'], ['impi.png', `${cwd}/`]]) {
      const r = await imp(['generate-image', '--prompt', 'a calm hero', '--out', out], { cwd, user, env: { IMPECCABLE_IMAGE_GEN_FAKE: '1' } });
      const file = out.replace(/^\//, '');
      const landed = await sh(`for d in / ${cwd}/; do if [[ -e "$d"${file} ]]; then stat -c '%n %U' "$d"${file}; fi; done`);
      expect(`${id}: generate-image --out ${out}`, `rc ${r.status} ${landed}`.trim(), user && base === '/' ? 'rc 1' : `rc 0 ${base}${file} ${id}`, r.text);
    }
  }
  assert.equal(wrong.length, 0, `${wrong.length} of ${checked} rows wrong\n${wrong.join('\n')}`);
  console.log(`root-names: ${checked} rows: impeccable reads, rewrites and creates /name in / and name in the working directory`);
}
