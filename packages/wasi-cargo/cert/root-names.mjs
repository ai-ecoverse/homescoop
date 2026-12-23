export default async function (ctx) {
  const { run, write, assert } = ctx;
  const P = '/cgnames';
  const D = `${P}/a/b`;
  const sh = async (script) => {
    const r = await run(['bash', '-c', script], { cwd: '/' });
    assert.equal(r.status, 0, `${script}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const { uid, gid } = await ctx.addUser({ name: 'cgname' });
  for (const [path, who] of Object.entries({
    '/cgn.toml': 'root', '/tmp/cgn.toml': 'tmp', '/cgnroot.toml': 'rootonly', '/cgnsecret.toml': 'secret', '/cgnlocked/in.toml': 'locked',
    [`${P}/cgn.toml`]: 'top', [`${P}/tmp/cgn.toml`]: 'toptmp', [`${P}/a/cgn.toml`]: 'a',
    [`${D}/cgn.toml`]: 'b', [`${D}/tmp/cgn.toml`]: 'btmp', [`${D}/cgnhere.toml`]: 'bhere', [`${D}/cgnsecret.toml`]: 'bopen',
  })) await write(path, `[zz]\nwho = "${who}"\n`);
  await sh(`chmod 600 /cgnsecret.toml && chmod 700 /cgnlocked && ln -s ${D} /cgnlink`);

  const wrong = [];
  let checked = 0;
  const cargo = async (args, { cwd, user, env = {} }) => {
    const r = await run(['cargo', ...args], { cwd, env: { HOME: user ? `/home/${user}` : '/root', ...env }, ...(user && { user }) });
    return { status: r.status, text: r.stdout + r.stderr };
  };
  const expect = (what, got, want, text = '') => {
    checked++;
    if (got !== want) wrong.push(`${what}: got ${got}, want ${want} ${text.replace(/\s+/g, ' ').slice(0, 240)}`);
  };
  const config = async (path, at) => {
    const r = await cargo(['--config', path, '-Zunstable-options', 'config', 'get', 'zz.who'], { ...at, env: { RUSTC_BOOTSTRAP: '1' } });
    return [/^zz\.who = "(\w+)"/m.exec(r.text)?.[1] ?? (/Permission denied/.test(r.text) ? 'denied' : /as a dotted key/.test(r.text) ? 'no file' : `rc ${r.status}`), r.text];
  };

  for (const user of [undefined, 'cgname']) {
    for (const [cwd, up, rows] of [
      [D, '../../../', [['cgn.toml', 'b'], ['tmp/cgn.toml', 'btmp'], ['../cgn.toml', 'a'], ['../../cgn.toml', 'top'], ['cgnhere.toml', 'bhere'], ['cgnsecret.toml', 'bopen'], ['cgnroot.toml', 'no file']]],
      [P, '../', [['cgn.toml', 'top'], ['tmp/cgn.toml', 'toptmp'], ['../../cgn.toml', 'root']]],
      ['/', '', [['tmp/cgn.toml', 'tmp'], ['../cgn.toml', 'root']]],
    ]) {
      for (const [path, want] of [
        ...rows,
        [`${up}cgn.toml`, 'root'],
        [`${up}cgnsecret.toml`, user ? 'denied' : 'secret'],
        ['/cgn.toml', 'root'],
        ['/tmp/cgn.toml', 'tmp'],
        ['/cgnroot.toml', 'rootonly'],
        ['/cgnhere.toml', 'no file'],
        ['/cgnsecret.toml', user ? 'denied' : 'secret'],
        ['/cgnlocked/in.toml', user ? 'no file' : 'locked'],
        ['/tmp/../cgn.toml', 'root'],
        ['/tmp/../../cgn.toml', 'root'],
        [`${D}/../cgn.toml`, 'a'],
        ['/cgnlink/cgn.toml', 'b'],
      ]) {
        const [got, text] = await config(path, { cwd, user });
        expect(`${user ?? 'root'} in ${cwd}: cargo --config ${path} config get`, got, want, text);
      }
    }
  }

  for (const user of [undefined, 'cgname']) {
    const id = user ?? 'root';
    const cwd = `/cgwork-${id}/a`;
    await write(`${cwd}/.keep`, '');
    if (user) await sh(`chown -R ${uid}:${gid} /cgwork-${id}`);
    for (const [path, base] of [[`/cgnew-${id}`, '/'], ['cgrel', `${cwd}/`]]) {
      const r = await cargo(['new', '--vcs', 'none', '--lib', path], { cwd, user });
      const file = `${path.replace(/^\//, '')}/Cargo.toml`;
      const landed = await sh(`for d in / ${cwd}/; do if [[ -e "$d"${file} ]]; then stat -c '%n %U' "$d"${file}; fi; done`);
      expect(`${id}: cargo new ${path}`, `rc ${r.status} ${landed}`.trim(), user && base === '/' ? 'rc 101' : `rc 0 ${base}${file} ${id}`, r.text);
    }
  }

  const manifest = (name) => `[package]\nname = "${name}"\nversion = "0.1.0"\nedition = "2021"\n[lib]\npath = "lib.rs"\n`;
  await write(`${P}/own/Cargo.toml`, manifest('own'));
  await write(`${P}/own/lib.rs`, '');
  await write(`${P}/alone/Cargo.toml`, `${manifest('alone')}[workspace]\n`);
  await write(`${P}/alone/lib.rs`, '');
  await write('/lib.rs', '');
  const located = async (at) => {
    const r = await cargo(['locate-project', '--message-format', 'plain'], at);
    return [r.text.trim().split('\n')[0], r.text];
  };
  try {
    await write('/Cargo.toml', manifest('at-the-root'));
    for (const user of [undefined, 'cgname']) {
      const id = user ?? 'root';
      const [top, topText] = await located({ cwd: D, user });
      expect(`${id}: locate-project, only /Cargo.toml above ${D}`, top, '/Cargo.toml', topText);
      const [own, ownText] = await located({ cwd: `${P}/own`, user });
      expect(`${id}: locate-project, the project's Cargo.toml wins over /Cargo.toml`, own, `${P}/own/Cargo.toml`, ownText);
    }
    await sh('chmod 600 /Cargo.toml');
    const metadata = (dir) => cargo(['metadata', '--no-deps', '--offline', '--format-version', '1'], { cwd: `${P}/${dir}`, user: 'cgname' });
    const own = await metadata('own');
    expect('cgname: metadata in a project, /Cargo.toml root 0600', `rc ${own.status} ${/failed to read `\/Cargo\.toml`|`\/Cargo\.toml`/.exec(own.text)?.[0] ?? ''}`, 'rc 101 `/Cargo.toml`', own.text);
    const alone = await metadata('alone');
    expect('cgname: metadata in a project with [workspace], /Cargo.toml root 0600', `rc ${alone.status}`, 'rc 0', alone.text);
  } finally {
    await sh('rm -f /Cargo.toml /lib.rs');
  }
  assert.equal(wrong.length, 0, `${wrong.length} of ${checked} rows wrong\n${wrong.join('\n')}`);
  console.log(`root-names: ${checked} rows: cargo reads and writes /name in / and name in the working directory, and finds /Cargo.toml`);
}
