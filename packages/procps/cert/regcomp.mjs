const jobs = ['sleep 201', 'sleep 2022', 'sleep 3e2', 'sleep 0004d'];

const rows = [
  ['groups and {n,m}', ['-f', '^(sl)e{2}p (2|0){3,4}'], ['sleep 2022', 'sleep 0004d']],
  ['anchors', ['-f', '^sleep 201$'], ['sleep 201']],
  ['a pattern without an anchor', ['-f', 'p 20'], ['sleep 201', 'sleep 2022']],
  ['alternation', ['-f', '(201|3e2)$'], ['sleep 201', 'sleep 3e2']],
  ['classes', ['-f', '[[:digit:]][[:alpha:]]'], ['sleep 3e2', 'sleep 0004d']],
  ['a negated bracket expression', ['-f', 'sleep [^23]'], ['sleep 0004d']],
  ['-i', ['-i', '-f', 'SLEEP 3E2'], ['sleep 3e2']],
  ['no -i', ['-f', 'SLEEP 3E2'], []],
  ['-x with the whole command line', ['-x', '-f', 'sleep 20.+'], ['sleep 201', 'sleep 2022']],
  ['-x with a part of it', ['-x', '-f', 'sleep 20'], []],
  ['the process name', ['^sle+p$'], jobs],
];

const invalid = [
  ['(sleep', "Missing ')'"],
  ['[sleep', "Missing ']'"],
  ['sleep{2,1}', 'Invalid contents of {}'],
  ['*sleep', 'Repetition not preceded by valid expression'],
  ['[[:nope:]]', 'Unknown character class name'],
];

export default async function (ctx) {
  const { run, assert, kernel } = ctx;
  const cwd = '/tmp';
  const started = await run(['bash', '-c', `${jobs.map((j) => `${j} & p+=($!)`).join('; ')}; for i in "\${p[@]}"; do n=0; until [[ $(</proc/$i/comm) == sleep ]] || ((n++ == 200)); do sleep 0.05; done; ((n <= 200)) || echo "$i is no sleep after 10 s" >&2; done; printf '%s\\n' "\${p[@]}"`], { cwd });
  assert.deepEqual([started.status, started.stderr], [0, ''], 'the four background jobs run sleep');
  const pids = started.stdout.trim().split('\n');
  assert.equal(pids.length, jobs.length, `start: ${JSON.stringify(started.stdout)}`);
  const sorted = (text) => text.split('\n').filter(Boolean).sort().map((l) => `${l}\n`).join('');
  const lines = (names) => sorted(jobs.map((j, i) => (names.includes(j) ? `${pids[i]} ${j}` : '')).join('\n'));
  const bad = [];
  const check = (what, r, status, stdout, stderr) => {
    if (r.status !== status || sorted(r.stdout) !== stdout || r.stderr !== stderr) bad.push(`${what}: rc ${r.status} ${JSON.stringify(r.stdout)} stderr ${JSON.stringify(r.stderr.slice(0, 200))}; want rc ${status} ${JSON.stringify(stdout)} stderr ${JSON.stringify(stderr)}`);
  };
  try {
    for (const [what, args, names] of rows) check(`${what}: pgrep -a ${args.join(' ')}`, await run(['pgrep', '-a', ...args], { cwd }), names.length ? 0 : 1, lines(names), '');
    for (const [pattern, message] of invalid) {
      for (const tool of ['pgrep', 'pkill']) check(`${tool} -f '${pattern}'`, await run([tool, '-f', pattern], { cwd }), 2, '', `${tool}: regex error: ${message}\n`);
    }
    check('pkill -f signals only what matches', await run(['pkill', '-e', '-f', '^sleep 0{3}4d$'], { cwd }), 0, `sleep killed (pid ${pids[3]})\n`, '');
    const long = `sleep 201${'?'.repeat(2 ** 19)}`;
    const from = Date.now();
    check('long pattern: pgrep -a -f with sleep 201 and 2^19 question marks', await run(['pgrep', '-a', '-f', long], { cwd }), 0, lines(['sleep 201', 'sleep 2022']), '');
    const ms = Date.now() - from;
    check('long pattern: pkill -0 -f with the same', await run(['pkill', '-0', '-f', long], { cwd }), 0, '', '');
    const total = rows.length + invalid.length * 2 + 3;
    assert.equal(bad.length, 0, `${bad.length} of ${total} rows differ:\n${bad.join('\n')}`);
    console.log(`regcomp: ${total} rows of pgrep and pkill patterns pass on slicc-kernel ${kernel.version}; pgrep took ${ms} ms with the long one`);
  } finally {
    await run(['bash', '-c', `kill ${pids.join(' ')} 2>/dev/null; :`], { cwd });
  }
}
