export default async function (ctx) {
  const { run, write, read, assert } = ctx;
  const P = '/rsnames';
  const D = `${P}/a/b`;
  const sh = async (script) => {
    const r = await run(['bash', '-c', script], { cwd: '/' });
    assert.equal(r.status, 0, `${script}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const { uid, gid } = await ctx.addUser({ name: 'rsname' });
  for (const [path, who] of Object.entries({
    '/rsn.rs': 'root', '/tmp/rsn.rs': 'tmp', '/rsnroot.rs': 'rootonly', '/rsnsecret.rs': 'secret', '/rsnlocked/in.rs': 'locked',
    [`${P}/rsn.rs`]: 'top', [`${P}/tmp/rsn.rs`]: 'toptmp', [`${P}/a/rsn.rs`]: 'a',
    [`${D}/rsn.rs`]: 'b', [`${D}/tmp/rsn.rs`]: 'btmp', [`${D}/rsnhere.rs`]: 'bhere', [`${D}/rsnsecret.rs`]: 'bopen',
  })) await write(path, `zz${who}\n`);
  await sh(`chmod 600 /rsnsecret.rs && chmod 700 /rsnlocked && ln -s ${D} /rsnlink`);

  const wrong = [];
  let checked = 0;
  const rustc = async (args, { cwd, user, PWD = cwd }) => {
    const r = await run(['rustc', '--edition', '2021', '--crate-type', 'lib', ...args], { cwd, env: { HOME: user ? `/home/${user}` : '/root', PWD }, ...(user && { user }) });
    return { status: r.status, text: r.stdout + r.stderr };
  };
  const expect = (what, got, want, text = '') => {
    checked++;
    if (got !== want) wrong.push(`${what}: got ${got}, want ${want} ${text.replace(/\s+/g, ' ').slice(0, 200)}`);
  };
  const shown = ({ status, text }) => /\bzz(\w+)/.exec(text)?.[1] ?? (/couldn't find file/.test(text) ? 'errno 44' : /permission denied when opening file/.test(text) ? 'errno 2' : /\(os error (\d+)\)/.exec(text) ? `errno ${/\(os error (\d+)\)/.exec(text)[1]}` : `rc ${status}`);

  for (const user of [undefined, 'rsname']) {
    const mine = (who) => (user ? 'errno 2' : who);
    for (const [cwd, up, rows] of [
      [D, '../../../', [['rsn.rs', 'b'], ['tmp/rsn.rs', 'btmp'], ['../rsn.rs', 'a'], ['../../rsn.rs', 'top'], ['rsnhere.rs', 'bhere'], ['rsnsecret.rs', 'bopen'], ['rsnroot.rs', 'errno 44']]],
      [P, '../', [['rsn.rs', 'top'], ['tmp/rsn.rs', 'toptmp'], ['../../rsn.rs', 'root'], ['a/b/../../rsn.rs', 'top']]],
      ['/', '', [['tmp/rsn.rs', 'tmp'], ['../rsn.rs', 'root']]],
    ]) {
      for (const [path, want] of [
        ...rows,
        [`${up}rsn.rs`, 'root'],
        [`${up}rsnsecret.rs`, mine('secret')],
        [`${up}rsnlocked/../rsn.rs`, mine('root')],
        ['/rsn.rs', 'root'],
        ['/tmp/rsn.rs', 'tmp'],
        ['/rsnroot.rs', 'rootonly'],
        ['/rsnhere.rs', 'errno 44'],
        ['/rsnsecret.rs', mine('secret')],
        ['/rsnlocked/in.rs', mine('locked')],
        ['/rsnlocked/../rsn.rs', mine('root')],
        ['/tmp/../rsn.rs', 'root'],
        ['/tmp/../../rsn.rs', 'root'],
        [`${D}/../rsn.rs`, 'a'],
        ['/rsnlink/../rsn.rs', 'a'],
        ['/rsnroot.rs/../rsn.rs', 'errno 54'],
        ['/rsnnone/../rsn.rs', 'errno 44'],
      ]) {
        const r = await rustc([path], { cwd, user });
        expect(`${user ?? 'root'} in ${cwd}: rustc ${path}`, shown(r), want, r.text);
      }
    }
  }

  for (const user of [undefined, 'rsname']) {
    const id = user ?? 'root';
    const cwd = `/rswork-${id}/a`;
    await write(`${cwd}/lib.rs`, 'pub fn f() {}\n');
    if (user) await sh(`chown -R ${uid}:${gid} /rswork-${id}`);
    const where = (file) => sh(`for d in / ${cwd}/; do if [[ -e "$d"${file} ]]; then stat -c '%n %U' "$d"${file}; fi; done`);
    for (const [args, file, base] of [
      [['-o', `/rso-${id}.rmeta`], `rso-${id}.rmeta`, '/'],
      [['--out-dir', `/rsd-${id}`], `rsd-${id}/liblib.rmeta`, '/'],
      [['-o', 'rso.rmeta'], 'rso.rmeta', `${cwd}/`],
      [['--out-dir', 'rsd'], 'rsd/liblib.rmeta', `${cwd}/`],
    ]) {
      const r = await rustc(['--emit=metadata', ...args, 'lib.rs'], { cwd, user });
      const refused = user && base === '/';
      expect(`${id}: rustc --emit=metadata ${args.join(' ')} lib.rs`, `rc ${r.status} ${await where(file)}`.trim(), refused ? 'rc 1' : `rc 0 ${base}${file} ${id}`, r.text);
    }
  }

  await write(`${P}/dbg/lib.rs`, 'pub fn f(x: u32) -> u32 { x.wrapping_mul(3) }\n');
  for (const PWD of [`${P}/dbg`, `${P}/a`, '/', '/nonexistent', '']) {
    const r = await rustc(['-g', '--emit=obj', '-o', 'dbg.o', 'lib.rs'], { cwd: `${P}/dbg`, PWD });
    const named = (await read(`${P}/dbg/dbg.o`))?.match(/\/rsnames\/\w+(?=\0)|\0\/(?=\0)|\/nonexistent/)?.[0] ?? `rc ${r.status}`;
    expect(`root: rustc -g --emit=obj with PWD=${PWD}: the working directory in the debug info`, named.replaceAll('\0', ''), `${P}/dbg`, r.text);
  }
  assert.equal(wrong.length, 0, `${wrong.length} of ${checked} rows wrong\n${wrong.join('\n')}`);
  console.log(`root-names: ${checked} rows: rustc reads and writes /name in / and name in the working directory, and takes the working directory from the system, not from PWD`);
}
