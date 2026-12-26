const PROGRAM = `use std::{env, fs, io};

fn show<T: std::fmt::Display>(arg: &str, result: io::Result<T>) {
    match result {
        Ok(value) => println!("{arg}={value}"),
        Err(err) => println!("{arg}={:?}", err.kind()),
    }
}

fn main() {
    for arg in env::args().skip(1) {
        let (op, path) = arg.split_once(':').unwrap_or((&arg, ""));
        match op {
            "read" => show(&arg, fs::read_to_string(path).map(|s| s.trim().to_string())),
            "write" => show(&arg, fs::write(path, "new\\n").map(|()| "ok")),
            "mkdir" => show(&arg, fs::create_dir(path).map(|()| "ok")),
            "rename" => {
                let (from, to) = path.split_once(',').unwrap();
                show(&arg, fs::rename(from, to).map(|()| "ok"))
            }
            "chdir" => show(&arg, env::set_current_dir(path).map(|()| "ok")),
            "cwd" => show(&arg, env::current_dir().map(|p| p.display().to_string())),
            _ => panic!("{arg}"),
        }
    }
}
`;

export default async function (ctx) {
  const { run, write, assert } = ctx;
  const P = '/cpnames';
  const D = `${P}/a/b`;
  const sh = async (script) => {
    const r = await run(['bash', '-c', script], { cwd: '/' });
    assert.equal(r.status, 0, `${script}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const { uid, gid } = await ctx.addUser({ name: 'cpname' });
  for (const [path, who] of Object.entries({
    '/cpn': 'root', '/tmp/cpn': 'tmp', '/cpnroot': 'rootonly', '/cpnsecret': 'secret', '/cpnlocked/in': 'locked',
    [`${P}/cpn`]: 'top', [`${P}/tmp/cpn`]: 'toptmp', [`${P}/a/cpn`]: 'a',
    [`${D}/cpn`]: 'b', [`${D}/tmp/cpn`]: 'btmp', [`${D}/cpnhere`]: 'bhere', [`${D}/cpnsecret`]: 'bopen',
  })) await write(path, `${who}\n`);
  await write('/cpbuild/p.rs', PROGRAM);
  await sh(`chmod 600 /cpnsecret && chmod 700 /cpnlocked && ln -s ${D} /cpnlink`);
  const built = await run(['rustc', '--edition', '2021', '-O', 'p.rs', '-o', 'p.wasm'], { cwd: '/cpbuild' });
  assert.equal(built.status, 0, built.stderr);
  await sh('chmod 755 /cpbuild/p.wasm');

  const wrong = [];
  let checked = 0;
  const expect = (what, got, want) => {
    checked++;
    if (got !== want) wrong.push(`${what}: got ${got}, want ${want}`);
  };
  const program = async (ops, { cwd, user, before = '' }) => {
    const r = await run(['bash', '-c', `${before}/cpbuild/p.wasm ${ops.join(' ')}`], { cwd, env: { HOME: user ? `/home/${user}` : '/root' }, ...(user && { user }) });
    const lines = r.stdout.trim().split('\n');
    return ops.map((op, i) => (lines[i]?.startsWith(`${op}=`) ? lines[i].slice(op.length + 1) : `rc ${r.status} ${r.stderr.trim().slice(0, 200)}`));
  };

  for (const user of [undefined, 'cpname']) {
    const id = user ?? 'root';
    for (const [cwd, up, rows] of [
      [D, '../../../', [['cpn', 'b'], ['./cpn', 'b'], ['tmp/cpn', 'btmp'], ['../cpn', 'a'], ['../../cpn', 'top'], ['cpnhere', 'bhere'], ['cpnsecret', 'bopen'], ['cpnroot', 'NotFound']]],
      [P, '../', [['cpn', 'top'], ['tmp/cpn', 'toptmp'], ['../../cpn', 'root']]],
      ['/', '', [['tmp/cpn', 'tmp'], ['../cpn', 'root']]],
    ]) {
      const names = [
        ...rows,
        [`${up}cpn`, 'root'],
        [`${up}cpnsecret`, user ? 'PermissionDenied' : 'secret'],
        ['/cpn', 'root'],
        ['/tmp/cpn', 'tmp'],
        ['/cpnroot', 'rootonly'],
        ['/cpnhere', 'NotFound'],
        ['/cpnsecret', user ? 'PermissionDenied' : 'secret'],
        ['/cpnlocked/in', user ? 'PermissionDenied' : 'locked'],
        ['/tmp/../cpn', 'root'],
        ['/tmp/../../cpn', 'root'],
        [`${D}/../cpn`, 'a'],
        ['/cpnlink/cpn', 'b'],
      ];
      const got = await program([...names.map(([name]) => `read:${name}`), 'cwd'], { cwd, user });
      names.forEach(([name, want], i) => expect(`${id} in ${cwd}: a program reads ${name}`, got[i], want));
      expect(`${id} in ${cwd}: current_dir`, got.at(-1), cwd);
      for (const PWD of [P, '/tmp', '/nothere', '']) {
        const [at, read] = await program(['cwd', 'read:cpn'], { cwd, user, before: `PWD='${PWD}' ` });
        expect(`${id} in ${cwd}, PWD=${PWD}: current_dir`, at, cwd);
        expect(`${id} in ${cwd}, PWD=${PWD}: a program reads cpn`, read, { [D]: 'b', [P]: 'top', '/': 'root' }[cwd]);
      }
    }
    const moved = ['chdir:..', 'cwd', 'read:cpn', 'read:/cpn', 'chdir:/tmp', 'cwd', 'read:cpn', 'read:../cpn', 'chdir:/', 'cwd', 'read:cpn', 'read:tmp/cpn'];
    const want = ['ok', `${P}/a`, 'a', 'root', 'ok', '/tmp', 'tmp', 'root', 'ok', '/', 'root', 'tmp'];
    (await program(moved, { cwd: D, user })).forEach((got, i) => expect(`${id} in ${D}: step ${i + 1} of ${moved.join(' ')}`, got, want[i]));

    const W = `/cpwork-${id}`;
    await write(`${W}/.keep`, '');
    if (user) await sh(`chown -R ${uid}:${gid} ${W}`);
    const ops = [`write:/cpnew-${id}`, `mkdir:/cpdir-${id}`, 'write:cprel', `write:tmp-${id}`, `rename:tmp-${id},/cpmoved-${id}`];
    const got = await program(ops, { cwd: W, user });
    ops.forEach((op, i) => expect(`${id} in ${W}: ${op}`, got[i], user && [0, 1, 4].includes(i) ? 'PermissionDenied' : 'ok'));
    const landed = await sh(`for f in {,${W}}/{cpnew-${id},cpdir-${id},cprel,tmp-${id},cpmoved-${id}}; do if [[ -e $f ]]; then stat -c '%n %U' $f; fi; done`);
    expect(`${id}: where the writes landed`, landed.replace(/\n/g, ', '), user
      ? `${W}/cprel ${id}, ${W}/tmp-${id} ${id}`
      : `/cpnew-${id} root, /cpdir-${id} root, /cpmoved-${id} root, ${W}/cprel root`);
  }
  const starts = [
    ['chdir:/tmp', 'cwd', 'read:cpn'],
    ['read:/cpn', 'chdir:/tmp', 'cwd', 'read:cpn'],
    ['chdir:/tmp', 'chdir:/cpnames', 'cwd', 'read:cpn'],
    ['chdir:tmp', 'cwd', 'read:cpn'],
    ['chdir:/nothere', 'cwd', 'read:cpn'],
    ['chdir:/tmp', 'write:cplanded', 'read:/tmp/cplanded'],
  ];
  const granted = [['ok', '/tmp', 'tmp'], ['root', 'ok', '/tmp', 'tmp'], ['ok', 'ok', P, 'top'], ['ok', `${D}/tmp`, 'btmp'], ['NotFound', D, 'b'], ['ok', 'ok', 'new']];
  const plain = [['ok', '/tmp', 'tmp'], ['b', 'ok', '/tmp', 'tmp'], ['ok', 'ok', P, 'top'], ['ok', '/tmp', 'tmp'], ['NotFound', '/', 'b'], ['ok', 'ok', 'new']];
  const first = async (who, argv, wants) => {
    for (const [i, ops] of starts.entries()) {
      const r = await run([...argv, ...ops], { cwd: D, env: { HOME: '/root' } });
      const got = r.stdout.trim().split('\n').map((line, j) => (line.startsWith(`${ops[j]}=`) ? line.slice(ops[j].length + 1) : line)).join(' ');
      expect(`${who} in ${D} starts with ${ops.join(' ')}`, got || r.stderr.slice(0, 200), wants[i].join(' '));
      await sh(`rm -f /tmp/cplanded ${D}/cplanded`);
    }
  };
  await first('a program started by its path', ['/cpbuild/p.wasm'], granted);

  for (const [name, extra, wants] of [['cpplain', {}, ['b', 'b', '/']], ['cpgranted', { preopenRoot: true }, ['b', 'root', D]]]) {
    await write(`/node_modules/${name}/package.json`, JSON.stringify({ name, version: '1.0.0', slicc: { abi: 'wasi', commands: { [name]: { wasm: 'p.wasm', ...extra } } } }));
    await sh(`cp /cpbuild/p.wasm /node_modules/${name}/p.wasm`);
    const ops = ['read:cpn', 'read:/cpn', 'cwd'];
    const r = await run([name, ...ops], { cwd: D });
    const lines = r.stdout.trim().split('\n');
    ops.forEach((op, i) => expect(`a package command ${JSON.stringify(extra)} in ${D}: ${op}`, lines[i]?.slice(op.length + 1) ?? r.stderr.slice(0, 200), wants[i]));
    await first(`a package command ${JSON.stringify(extra)}`, [name], extra.preopenRoot ? granted : plain);
  }
  assert.equal(wrong.length, 0, `${wrong.length} of ${checked} rows wrong\n${wrong.join('\n')}`);
  console.log(`compiled-names: ${checked} rows: a program that rustc built reads and writes /name in / and name in the working directory, and knows its working directory`);
}
