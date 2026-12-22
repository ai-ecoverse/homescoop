const USER = 'fio';
const GOOD = {
  numbers: '4 1.5 -2.25 3.0 4.125',
  complex: '(1.0,2.0) (4.0,-3.0)',
  label: 'wasix  f2c',
  file: '   1     1.500\n   2     2.250\n   3    -3.125\n',
  stale: false,
};
const BROKEN = [
  ['another number on stdin', { numbers: '4 1.5 -2.25 3.5 4.125' }, 'numbers  4    1.500   -2.250    3.500    4.125', ['READ (*, *)', 'WRITE (11) and CLOSE']],
  ['a conjugated numerator', { complex: '(1.0,-2.0) (4.0,-3.0)' }, 'a/b    .40000   -.20000', ['COMPLEX*16 a/b', 'COMPLEX*16 b/a']],
  ['another text line', { label: 'wasix f2c' }, 'label [wasix f2c       ]', ["READ (*, '(A)')", 'a unit STOP closes']],
  ['another record in the file', { file: '   1     1.500\n   2     2.250\n   3    -3.250\n' }, 'file  3    -3.750', ['READ (10) to END=', 'internal WRITE']],
  ['no input file', { file: null }, 'open iostat  44', ["OPEN STATUS='OLD'", 'READ (10) to END=', 'internal WRITE', "OPEN STATUS='NEW'", 'WRITE (11) and CLOSE', 'a unit STOP closes', 'STOP 3']],
  ['an output file that exists', { stale: true }, 'new iostat 128', ["OPEN STATUS='NEW'", 'WRITE (11) and CLOSE', 'a unit STOP closes', 'STOP 3']],
];

async function probe(run, who, change = {}) {
  const input = { dir: who.home, ...GOOD, ...change };
  const as = { cwd: who.home, ...(who.user && { user: who.user }) };
  const sh = async (script, stdin) => {
    const r = await run(['bash', '-c', script], { ...as, stdin });
    return `rc=${r.status} ${r.stdout}${r.stderr}`;
  };
  await sh('rm -f fio-in.txt fio-out.txt fio-open.txt');
  if (input.file !== null) await sh('cat > fio-in.txt', input.file);
  if (input.stale) await sh('echo stale > fio-out.txt');
  const r = await run(['fio-pic'], { ...as, stdin: `${input.numbers}\n${input.complex}\n${input.label}\n${input.dir}\n` });
  const lines = r.stdout.split('\n');
  const out = (word) => lines.find((l) => l.startsWith(word)) ?? null;
  const table = [
    ['#ifdef __wasm32__', out('cpp'), 'cpp wasm32'],
    ['READ (*, *)', out('numbers'), 'numbers  4    1.500   -2.250    3.000    4.125'],
    ["READ (*, '(A)')", out('label'), 'label [wasix  f2c      ]'],
    ['COMPLEX*16 a/b', out('a/b'), 'a/b   -.08000    .44000'],
    ['COMPLEX*16 b/a', out('b/a'), 'b/a   -.40000  -2.20000'],
    ["OPEN STATUS='OLD'", out('open'), 'open iostat   0'],
    ['READ (10) to END=', out('file'), 'file  3    -3.375'],
    ['internal WRITE', out('internal'), 'internal [rec=003 sum=   -3.375           ]'],
    ["OPEN STATUS='NEW'", out('new'), 'new iostat   0'],
    ['WRITE (11) and CLOSE', await sh('stat -c "%a %u:%g" fio-out.txt && cat fio-out.txt'), `rc=0 644 ${who.ids}\n   1     1.500\n   2    -2.250\n   3     3.000\n   4     4.125\n`],
    ['a unit STOP closes', await sh('cat fio-open.txt'), 'rc=0 still open: wasix  f2c      \n'],
    ['STOP 3', `rc=${r.status} ${r.stderr}`, 'rc=0 STOP 3 statement executed\n'],
  ];
  const failed = table.filter(([, got, want]) => got !== want);
  return { lines, stderr: r.stderr, failed, rows: failed.map(([row]) => row), count: table.length };
}

export default async function (ctx) {
  const { run, assert, addUser } = ctx;
  const u = await addUser({ name: USER });
  const people = [
    { name: 'root', home: '/root', ids: '0:0' },
    { name: USER, home: u.home, ids: `${u.uid}:${u.gid}`, user: USER },
  ];
  assert.notEqual(u.uid, 0);
  for (const who of people) {
    const good = await probe(run, who);
    assert.deepEqual(good.failed, [], `${who.name}: [row, got, want] in ${JSON.stringify(good.lines)} ${good.stderr}`);
    console.log(`fio as ${who.name} (${who.ids}) in ${who.home}: ${good.count} rows`);
    for (const [name, change, says, rows] of BROKEN) {
      const bad = await probe(run, who, change);
      assert.ok(bad.lines.includes(says), `${who.name}: ${name}: no '${says}' in ${JSON.stringify(bad.lines)} ${bad.stderr}`);
      assert.deepEqual(bad.rows, rows, `${who.name}: ${name}: the rows that fail`);
      console.log(`fio as ${who.name}, NEGATIVE ${name}: '${says}', fails ${rows.join(', ')}`);
    }
  }
  const [, user] = people;
  const denied = await probe(run, user, { dir: '/root' });
  assert.ok(denied.lines.includes('open iostat   2'), `${USER} opens a file in /root: ${JSON.stringify(denied.lines)} ${denied.stderr}`);
  assert.equal(denied.stderr, 'STOP no input statement executed\n');
  console.log(`fio as ${USER}: OPEN of a file in /root is iostat 2 (Permission denied)`);
}
