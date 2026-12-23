const TEXT = 'alpha beta\nfoo(bar) 2025-12-22\naaaa\nMixed CASE line\ncaf\u00e9 na\u00efve \u4e2d\u6587\ntab\there\nend a.c abc\n';
const NOT_FOUND = 'Pattern not found  (press RETURN)';
const INVALID = 'Invalid pattern  (press RETURN)';

const rows = [
  ['([0-9]+)-([0-9]{2})-([0-9]{2})', ['2025', '-', '12', '22']],
  ['a{2,3}$', ['aaa']],
  ['^(alpha|end)', ['alpha', 'end']],
  ['[[:upper:]]+ ', ['CASE ']],
  ['[^[:alnum:][:space:]]', ['(', ')', '-', '.']],
  ['a\\.c', ['a.c']],
  ['a.c', ['a.c', 'abc']],
  ['mixed case', [NOT_FOUND]],
  ['mixed case', ['Mixed CASE'], ['-i']],
  ['na.ve', ['na\u00efve']],
  ['[\u4e00-\u9fff]+', ['\u4e2d\u6587']],
  ['(a', [INVALID]],
  ['[a', [INVALID]],
  ['a{2,1}', [INVALID]],
];

const marked = (s) => [...new Set([...s.matchAll(/\x1b\[7m([^\x1b]*)\x1b\[27m/g)].map((m) => m[1]).filter((t) => !t.endsWith('(END)')))];

export default async function (ctx) {
  const { run, pty, assert } = ctx;
  const cwd = '/home/search';
  const mk = await run(['mkdir', '-p', cwd], { cwd: '/home' });
  assert.equal(mk.status, 0, `mkdir stderr=${mk.stderr}`);
  const w = await run(['bash', '-c', 'cat > f.txt'], { cwd, stdin: TEXT });
  assert.equal(w.status, 0, `write f.txt stderr=${w.stderr}`);

  for (const [pattern, want, opts = []] of rows) {
    const what = `less ${[...opts, `/${pattern}`].join(' ')}`;
    const message = want[0] === NOT_FOUND || want[0] === INVALID;
    const shown = (message ? want[0] : want.at(-1)).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const r = await pty(['less', '-X', ...opts, 'f.txt'], {
      cwd,
      cols: 60,
      rows: 12,
      steps: [
        { expect: '\\(END\\)' },
        { write: `/${pattern}\r` },
        { expect: `\\x1b\\[7m${shown}\\x1b\\[27m` },
        ...(message ? [{ write: '\r' }] : []),
        { expect: '\\(END\\)' },
        { write: 'q' },
      ],
    });
    assert.equal(r.status, 0, `${what}: status=${r.status} failed=${JSON.stringify(r.failedStep)} out=${JSON.stringify(r.out)}`);
    assert.deepEqual(marked(r.out), want, `${what}: the highlighted text`);
  }

  const filter = await pty(['less', '-X', 'f.txt'], {
    cwd,
    cols: 60,
    rows: 12,
    steps: [{ expect: '\\(END\\)' }, { write: '&^(aaaa|end)\r' }, { expect: 'aaaa[^\\n]*\\n[^\\n]*end a\\.c abc' }, { expect: '\\(END\\)' }, { write: 'q' }],
  });
  assert.equal(filter.status, 0, `less &pattern: status=${filter.status} failed=${JSON.stringify(filter.failedStep)} out=${JSON.stringify(filter.out)}`);
  console.log(`search: ${rows.length} typed patterns and one & filter give 668.0.0-9's output`);
}
