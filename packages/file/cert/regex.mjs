const TEXT = 'Name: alpha-42\nsecond LINE 2025-12-22\nna\u00efve caf\u00e9\nend\n';

const rows = [
  ['groups', '([a-z]+)-([0-9]{2})$', '', 'alpha-42'],
  ['{n} after a group', '[0-9]{4}(-[0-9]{2}){2}', '', '2025-12-22'],
  ['a line start', '\\^second', '', 'second'],
  ['a line start that is none', '\\^LINE', '', null],
  ['alternation at a line end', '(omega|end)$', '', 'end'],
  ['a class', '[[:upper:]]{4}', '', 'LINE'],
  ['a negated class', '[^[:alpha:]]+', '', ': '],
  ['/c', 'second\\ line', '/c', 'second LINE'],
  ['no /c', 'second\\ line', '', null],
  ['a dot over UTF-8', 'na.*ve', '', 'na\\303\\257ve'],
  ['/1l with a match in line 1', 'alpha', '/1l', 'alpha'],
  ['/1l with a match in line 4', 'end', '/1l', null],
];

const invalid = [
  ['(a', "regex error 8 for `(a', (Missing ')')"],
  ['[a', "regex error 7 for `[a', (Missing ']')"],
  ['a{2,1}', "regex error 10 for `a{2,1}', (Invalid contents of {})"],
  ['[[:nope:]]', "regex error 4 for `[[:nope:]]', (Unknown character class name)"],
];

export default async function (ctx) {
  const { run, assert } = ctx;
  const cwd = '/home/regex';
  const mk = await run(['mkdir', '-p', cwd], { cwd: '/home' });
  assert.equal(mk.status, 0, `mkdir stderr=${mk.stderr}`);
  const put = async (name, text) => {
    const w = await run(['bash', '-c', `cat > ${name}`], { cwd, stdin: text });
    assert.equal(w.status, 0, `write ${name} stderr=${w.stderr}`);
  };
  await put('data', TEXT);
  for (const [what, pattern, flags, match] of rows) {
    await put('magic', `0 regex${flags} ${pattern} match [%s]\n`);
    const r = await run(['file', '-b', '-m', 'magic', 'data'], { cwd });
    assert.deepEqual([r.status, r.stdout, r.stderr], [0, `${match === null ? '' : `match [${match}], `}Unicode text, UTF-8 text\n`, ''], `${what}: 0 regex${flags} ${pattern}`);
  }
  for (const [pattern, message] of invalid) {
    await put('magic', `0 regex ${pattern} match\n`);
    const r = await run(['file', '-b', '-m', 'magic', 'data'], { cwd });
    assert.deepEqual([r.status, r.stdout], [1, ''], `an invalid pattern ${pattern}: stderr=${r.stderr}`);
    assert.ok(r.stderr.startsWith(`file: line 1: ${message}`), `an invalid pattern ${pattern}: ${JSON.stringify(r.stderr)}`);
  }
  console.log(`regex: ${rows.length} regex tests in a magic file of one's own and ${invalid.length} invalid ones give 5.48.0-1's output`);
}
