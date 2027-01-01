const P = '/cpnames';
const D = `${P}/a/b`;
const FILES = {
  '/cpn': 'root', '/tmp/cpn': 'tmp', '/cpnroot': 'rootonly', '/cpnsecret': 'secret', '/cpnlocked/in': 'locked',
  [`${P}/cpn`]: 'top', [`${P}/tmp/cpn`]: 'toptmp', [`${P}/a/cpn`]: 'a',
  [`${D}/cpn`]: 'b', [`${D}/tmp/cpn`]: 'btmp', [`${D}/cpnhere`]: 'bhere', [`${D}/cpnsecret`]: 'bopen',
};
const FOLDERS = [
  [D, '../../../', [['cpn', 'b'], ['./cpn', 'b'], ['tmp/cpn', 'btmp'], ['./tmp/cpn', 'btmp'], ['../cpn', 'a'], ['../../cpn', 'top'], ['cpnhere', 'bhere'], ['cpnsecret', 'bopen'], ['cpnroot', 'NotFound']]],
  [P, '../', [['cpn', 'top'], ['tmp/cpn', 'toptmp'], ['../../cpn', 'root']]],
  ['/', '', [['tmp/cpn', 'tmp'], ['../cpn', 'root']]],
];
const MOVES = ['chdir:..', 'cwd', 'read:cpn', 'read:/cpn', 'chdir:/tmp', 'cwd', 'read:cpn', 'read:../cpn', 'chdir:/', 'cwd', 'read:cpn', 'read:tmp/cpn'];
const MOVED = ['ok', `${P}/a`, 'a', 'root', 'ok', '/tmp', 'tmp', 'root', 'ok', '/', 'root', 'tmp'];
const STARTS = [
  ['chdir:/tmp', 'cwd', 'read:cpn'],
  ['read:/cpn', 'chdir:/tmp', 'cwd', 'read:cpn'],
  ['chdir:/tmp', 'chdir:/cpnames', 'cwd', 'read:cpn'],
  ['chdir:tmp', 'cwd', 'read:cpn'],
  ['chdir:/nothere', 'cwd', 'read:cpn'],
  ['chdir:/tmp', 'write:cplanded', 'read:/tmp/cplanded'],
];
const GRANTED = [['ok', '/tmp', 'tmp'], ['root', 'ok', '/tmp', 'tmp'], ['ok', 'ok', P, 'top'], ['ok', `${D}/tmp`, 'btmp'], ['NotFound', D, 'b'], ['ok', 'ok', 'new']];
const PLAIN = [['ok', '/tmp', 'tmp'], ['b', 'ok', '/tmp', 'tmp'], ['ok', 'ok', P, 'top'], ['ok', '/tmp', 'tmp'], ['NotFound', '/', 'b'], ['ok', 'ok', 'new']];

export async function compiledNames(ctx, { build, programs, plain = { names: ['b', 'b', '/'], starts: PLAIN } }) {
  const { run, write, assert } = ctx;
  const sh = async (script) => {
    const r = await run(['bash', '-c', script], { cwd: '/' });
    assert.equal(r.status, 0, `${script}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const { uid, gid } = await ctx.addUser({ name: 'cpname' });
  for (const [path, who] of Object.entries(FILES)) await write(path, `${who}\n`);
  await write('/cpbuild/.keep', '');
  await sh(`chmod 600 /cpnsecret && chmod 700 /cpnlocked && ln -s ${D} /cpnlink`);
  await build('/cpbuild');

  const wrong = [];
  let checked = 0;
  const expect = (what, got, want) => {
    checked++;
    if (got !== want) wrong.push(`${what}: got ${got}, want ${want}`);
  };
  for (const { wasm, label = 'a program', moves = true } of programs) {
    await sh(`chmod 755 /cpbuild/${wasm}`);
    const program = async (ops, { cwd, user, before = '' }) => {
      const r = await run(['bash', '-c', `${before}/cpbuild/${wasm} ${ops.join(' ')}`], { cwd, env: { HOME: user ? `/home/${user}` : '/root' }, ...(user && { user }) });
      const lines = r.stdout.trim().split('\n');
      return ops.map((op, i) => (lines[i]?.startsWith(`${op}=`) ? lines[i].slice(op.length + 1) : `rc ${r.status} ${r.stderr.trim().slice(0, 200)}`));
    };
    for (const user of [undefined, 'cpname']) {
      const id = user ?? 'root';
      const denied = user ? 'PermissionDenied' : null;
      for (const [cwd, up, rows] of FOLDERS) {
        const names = [
          ...rows,
          [`${up}cpn`, 'root'],
          [`${up}cpnsecret`, denied ?? 'secret'],
          ['/cpn', 'root'],
          ['/tmp/cpn', 'tmp'],
          ['/cpnroot', 'rootonly'],
          ['/cpnhere', 'NotFound'],
          ['/cpnsecret', denied ?? 'secret'],
          ['/cpnlocked/in', denied ?? 'locked'],
          ['/tmp/../cpn', 'root'],
          ['/tmp/../../cpn', 'root'],
          [`${D}/../cpn`, 'a'],
          [`${D}/tmp/cpn`, 'btmp'],
          ['/cpnlink/cpn', 'b'],
        ];
        const got = await program([...names.map(([name]) => `read:${name}`), ...(moves ? ['cwd'] : [])], { cwd, user });
        names.forEach(([name, want], i) => expect(`${id} in ${cwd}: ${label} reads ${name}`, got[i], want));
        if (moves) expect(`${id} in ${cwd}: ${label} names its directory`, got.at(-1), cwd);
        for (const PWD of [P, '/tmp', '/nothere', '']) {
          const [read, at] = await program(['read:cpn', ...(moves ? ['cwd'] : [])], { cwd, user, before: `PWD='${PWD}' ` });
          if (moves) expect(`${id} in ${cwd}, PWD=${PWD}: ${label} names its directory`, at, cwd);
          expect(`${id} in ${cwd}, PWD=${PWD}: ${label} reads cpn`, read, { [D]: 'b', [P]: 'top', '/': 'root' }[cwd]);
        }
      }
      if (moves) (await program(MOVES, { cwd: D, user })).forEach((got, i) => expect(`${id} in ${D}: ${label}, step ${i + 1} of ${MOVES.join(' ')}`, got, MOVED[i]));

      const tag = `${id}-${wasm}`;
      const W = `/cpwork-${tag}`;
      await write(`${W}/tmp/.keep`, '');
      if (user) await sh(`chown -R ${uid}:${gid} ${W}`);
      const inRoot = [`write:/cpnew-${tag}`, `mkdir:/cpdir-${tag}`, `rename:cpgo-${tag},/cpgone-${tag}`];
      const ops = [`write:cpgo-${tag}`, ...inRoot, `write:cprel-${tag}`, `write:tmp/cprel2-${tag}`, `write:./tmp/cprel3-${tag}`, `write:${W}/tmp/cpabs-${tag}`, `write:/tmp/cpabs2-${tag}`];
      const got = await program(ops, { cwd: W, user });
      ops.forEach((op, i) => expect(`${id} in ${W}: ${label}, ${op}`, got[i], (inRoot.includes(op) && denied) || 'ok'));
      const landed = await sh(`shopt -s nullglob; stat -c '%n %U' {,/tmp,${W},${W}/tmp}/cp[ndgra]*-${tag}`);
      const right = [
        ...(user ? [] : [`/cpnew-${tag}`, `/cpdir-${tag}`, `/cpgone-${tag}`]), `/tmp/cpabs2-${tag}`, ...(user ? [`${W}/cpgo-${tag}`] : []), `${W}/cprel-${tag}`,
        `${W}/tmp/cprel2-${tag}`, `${W}/tmp/cprel3-${tag}`, `${W}/tmp/cpabs-${tag}`,
      ];
      expect(`${id}: where the writes of ${label} landed`, landed.split('\n').sort().join(', '), right.map((f) => `${f} ${id}`).sort().join(', '));
    }
    const first = async (who, argv, wants) => {
      for (const [i, ops] of moves ? STARTS.entries() : []) {
        const r = await run([...argv, ...ops], { cwd: D, env: { HOME: '/root' } });
        const got = r.stdout.trim().split('\n').map((line, j) => (line.startsWith(`${ops[j]}=`) ? line.slice(ops[j].length + 1) : line)).join(' ');
        expect(`${who} in ${D} starts with ${ops.join(' ')}`, got || r.stderr.slice(0, 200), wants[i].join(' '));
        await sh(`rm -f /tmp/cplanded ${D}/cplanded`);
      }
    };
    await first(`${label} started by its path`, [`/cpbuild/${wasm}`], GRANTED);

    for (const [name, extra, wants] of [['cpplain', {}, plain.names], ['cpgranted', { preopenRoot: true }, ['b', 'root', D]]]) {
      await write(`/node_modules/${name}/package.json`, JSON.stringify({ name, version: '1.0.0', slicc: { abi: 'wasi', commands: { [name]: { wasm: 'p.wasm', ...extra } } } }));
      await sh(`cp /cpbuild/${wasm} /node_modules/${name}/p.wasm`);
      const ops = ['read:cpn', 'read:/cpn', ...(moves ? ['cwd'] : [])];
      const r = await run([name, ...ops], { cwd: D });
      const lines = r.stdout.trim().split('\n');
      ops.forEach((op, i) => expect(`${label} as a package command ${JSON.stringify(extra)} in ${D}: ${op}`, lines[i]?.slice(op.length + 1) ?? r.stderr.slice(0, 200), wants[i]));
      await first(`${label} as a package command ${JSON.stringify(extra)}`, [name], extra.preopenRoot ? GRANTED : plain.starts);
    }
  }
  assert.equal(wrong.length, 0, `${wrong.length} of ${checked} rows wrong\n${wrong.join('\n')}`);
  return checked;
}
