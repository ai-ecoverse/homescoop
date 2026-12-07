import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const FILE = 'scripts/browser-cert/known-limits.json';

function knownLimits() {
  const near = fileURLToPath(new URL(`../../../${FILE}`, import.meta.url));
  const at = [near, join(process.cwd(), FILE)].find((p) => existsSync(p));
  if (!at) throw new Error(`limits.mjs: no ${FILE} at ${near} or under ${process.cwd()}`);
  return JSON.parse(readFileSync(at, 'utf8')).limits || [];
}

const ROWS = [
  {
    option: 'split --filter=CMD',
    setup: 'seq 10 > in',
    cmd: "split -l 5 --filter='cat > $FILE' in",
    after: 'ls',
    want: 'in\n',
    what: 'no piece is written',
  },
  {
    option: 'sort --compress-program=PROG',
    setup: 'seq 5000 > in && sort in > ref',
    cmd: 'sort -S 1 --compress-program=cat -o out in',
    after: 'sort -c out && test "$(md5sum < out)" = "$(md5sum < ref)" && wc -l < out',
    want: '5000\n',
    what: 'sort still sorts, through plain temp files',
  },
  {
    option: 'mv --exchange',
    setup: 'echo a > a && echo b > b',
    cmd: 'mv --exchange a b',
    after: 'cat a b',
    want: 'a\nb\n',
    what: 'both files stay as they were',
  },
];

export default async function (ctx) {
  const { run, assert } = ctx;
  const mine = knownLimits().filter((l) => l.package === ctx.npmName && l.spec === 'limits.mjs');
  assert.deepEqual(
    mine.map((l) => l.option).sort(),
    ROWS.map((r) => r.option).sort(),
    `${FILE} documents exactly the options limits.mjs runs`,
  );
  for (const [i, row] of ROWS.entries()) {
    const limit = mine.find((l) => l.option === row.option);
    if (!limit) continue;
    const dir = `/tmp/hs2430/${i}`;
    const r = await run(['bash', '-c', `rm -rf ${dir} && mkdir -p ${dir} && cd ${dir} && ${row.setup} && ${row.cmd}`], { cwd: '/tmp' });
    const all = `${row.cmd}: rc=${r.status}\n--- stdout\n${r.stdout}\n--- stderr\n${r.stderr}`;
    assert.equal(r.status, limit.rc, `${row.option} exits ${limit.rc}, as ${FILE} says: ${all}`);
    assert.equal(r.stderr.split('\n').filter(Boolean).length, 1, `${row.option} prints one error line: ${all}`);
    assert.match(r.stderr, new RegExp(limit.case, 'm'), `${row.option} fails the way ${FILE} says (${limit.case}): ${all}`);
    const after = await run(['bash', '-c', `cd ${dir} && ${row.after}`], { cwd: '/tmp' });
    assert.equal(after.stdout, row.want, `${row.option}: ${row.what}: ${row.after}: rc=${after.status} ${after.stdout}${after.stderr}`);
  }
  console.log(`limits: ${ROWS.map((r) => r.option).join(', ')} checked against ${FILE}`);
}
