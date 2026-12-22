export default async function (ctx) {
  const { run, write, assert } = ctx;
  await write('home/edge/u.txt', 'wörld\nworld\nwrd\n');
  await write('home/edge/z.txt', 'foo\nbar\nFOO\nbaz\n');
  await write('home/edge/pats.txt', 'needle\nhay\n');
  await write('home/edge/hay.txt', 'one needle\nhay\nx.y\n');
  await write('home/edge/d/a.txt', 'a x\nb\n');
  await write('home/edge/d/sub/b.txt', 'q z\n');
  await write('home/edge/bt.txt', `${'aaaa '.repeat(8)}${'a'.repeat(25)}!\n`);
  const warn = (cmd, opt) => `${cmd}: warning: ${cmd} is obsolescent; using grep ${opt}\n`;
  const E = warn('egrep', '-E');
  const F = warn('fgrep', '-F');
  const utf8 = { LC_ALL: 'C.UTF-8' };
  const c = { LC_ALL: 'C' };
  const cases = [
    [['egrep', 'x|q'], {}, 'x1\nab\nq2\n', 0, 'x1\nq2\n', E],
    [['fgrep', 'x.y'], {}, 'x.y\nxzy\n', 0, 'x.y\n', F],
    [['fgrep', '-f', 'pats.txt', 'hay.txt'], {}, undefined, 0, 'one needle\nhay\n', F],
    [['fgrep', '-rx', 'q z', 'd'], {}, undefined, 0, 'd/sub/b.txt:q z\n', F],
    [['grep', '-oP', 'w\\S+d', 'u.txt'], {}, undefined, 0, 'wörld\nworld\nwrd\n', ''],
    [['grep', '-oP', 'w.r', 'u.txt'], utf8, undefined, 0, 'wör\nwor\n', ''],
    [['grep', '-oP', 'w.r', 'u.txt'], c, undefined, 0, 'wor\n', ''],
    [['grep', '-cP', '^\\w+$', 'u.txt'], utf8, undefined, 0, '3\n', ''],
    [['grep', '-cP', '^\\w+$', 'u.txt'], c, undefined, 0, '2\n', ''],
    [['grep', '-zoP', 'bar\\nFOO', 'z.txt'], {}, undefined, 0, 'bar\nFOO\0', ''],
    [['grep', '-czP', 'bar\\nFOO', 'z.txt'], {}, undefined, 0, '1\n', ''],
    [['grep', '-cP', '^(\\w+\\s?)*$', 'bt.txt'], {}, undefined, 2, '', "grep: bt.txt: exceeded PCRE's backtracking limit\n"],
  ];
  for (const [argv, env, stdin, status, stdout, stderr] of cases) {
    const r = await run(argv, { cwd: '/home/edge', env, ...(stdin !== undefined && { stdin }) });
    const what = `${Object.entries(env).map(([k, v]) => `${k}=${v} `).join('')}${argv.join(' ')}${stdin !== undefined ? ' < stdin' : ''}`;
    assert.equal(r.stdout, stdout, `${what}: stdout`);
    assert.equal(r.stderr, stderr, `${what}: stderr`);
    assert.equal(r.status, status, `${what}: rc`);
  }
  const rec = await run(['egrep', '-rn', 'x|z', 'd'], { cwd: '/home/edge' });
  assert.equal(rec.status, 0, `egrep -rn 'x|z' d: rc=${rec.status} stderr=${rec.stderr}`);
  assert.equal(rec.stderr, E, "egrep -rn 'x|z' d: stderr");
  assert.deepEqual(rec.stdout.split('\n').sort(), ['', 'd/a.txt:1:a x', 'd/sub/b.txt:1:q z'], "egrep -rn 'x|z' d");
  const v = await run(['grep', '-V'], { cwd: '/home/edge' });
  assert.equal(v.status, 0, `grep -V: ${v.stderr}`);
  assert.equal(v.stdout.replace(/ \d{4}-\d\d-\d\d\n$/, ' <date>\n'), [
    'grep (GNU grep) 3.12',
    'Copyright (C) 2025 Free Software Foundation, Inc.',
    'License GPLv3+: GNU GPL version 3 or later <https://gnu.org/licenses/gpl.html>.',
    'This is free software: you are free to change and redistribute it.',
    'There is NO WARRANTY, to the extent permitted by law.',
    '',
    'Written by Mike Haertel and others; see',
    '<https://git.savannah.gnu.org/cgit/grep.git/tree/AUTHORS>.',
    '',
    'grep -P uses PCRE2 10.50 <date>',
    '',
  ].join('\n'), 'grep -V');
  console.log("perl-regexp-edge: egrep/fgrep on stdin, with -f and -r; -P on UTF-8 (C.UTF-8 and C), -zP across lines, PCRE2's backtracking limit (rc 2), grep -V names PCRE2 10.50");
}
