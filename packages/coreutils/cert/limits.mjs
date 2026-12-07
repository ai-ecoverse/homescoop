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

const LIMITS = [
  {
    option: 'mv --exchange',
    setup: 'echo a > a && echo b > b',
    cmd: 'mv --exchange a b',
    after: 'cat a b',
    want: 'a\nb\n',
    what: 'both files stay as they were',
  },
];

const GZ = '#!/bin/sh\\necho "prog $*" >> /tmp/hs2433/gz/log\\nexec gzip "$@"\\n';

const USES = [
  {
    option: 'split --filter=CMD',
    setup: 'seq 10 > in',
    cmd: "split -l 5 --filter='cat > $FILE' in",
    after: 'ls && cat xaa && echo -- && cat xab',
    want: 'in\nxaa\nxab\n1\n2\n3\n4\n5\n--\n6\n7\n8\n9\n10\n',
    what: 'each piece goes through CMD, which reads it from its stdin, a pipe, to the end',
  },
  {
    option: 'split -n r/3 --filter=CMD',
    setup: 'seq 30000 > in',
    cmd: "split -n r/3 --filter='wc -l > $FILE' in",
    after: 'cat xaa xab xac',
    want: '10000\n10000\n10000\n',
    what: 'three filters run at once, each sees the end of its own pipe, and no line is lost',
  },
  {
    option: 'sort --compress-program=gzip',
    setup: 'seq 5000 > in && sort in > ref',
    cmd: 'sort -S 1 --compress-program=gzip -o out in',
    after: 'sort -c out && test "$(md5sum < out)" = "$(md5sum < ref)" && wc -l < out',
    want: '5000\n',
    what: 'the output is byte-identical to a plain sort',
  },
  {
    option: 'sort --compress-program=PROG',
    dir: 'gz',
    setup: `printf '${GZ}' > gz && chmod +x gz && seq 2000 > in && sort in > ref`,
    cmd: 'sort -S 1 --compress-program=./gz -o out in',
    after: 'test "$(md5sum < out)" = "$(md5sum < ref)" && sort log | uniq -c',
    check(assert, out, all) {
      const runs = Object.fromEntries(out.trim().split('\n').map((l) => l.trim().split(/\s+/)).map(([n, ...w]) => [w.join(' '), Number(n)]));
      assert.deepEqual(Object.keys(runs).sort(), ['prog', 'prog -d'], `sort runs PROG and PROG -d, nothing else (homescoop#2433): ${all}`);
      assert.ok(runs.prog > 1, `sort compresses more than one temp file through PROG (homescoop#2433): ${all}`);
      assert.equal(runs['prog -d'], runs.prog, `sort reads every compressed temp file back through PROG -d (homescoop#2433): ${all}`);
    },
    what: 'every temp file goes through PROG, and back through PROG -d',
  },
];

export default async function (ctx) {
  const { run, assert } = ctx;
  const mine = knownLimits().filter((l) => l.package === ctx.npmName && l.spec === 'limits.mjs' && l.option);
  assert.deepEqual(
    mine.map((l) => l.option).sort(),
    LIMITS.map((r) => r.option).sort(),
    `${FILE} documents exactly the options limits.mjs runs as limits`,
  );
  const shell = (dir, cmd) => run(['bash', '-c', `cd ${dir} && ${cmd}`], { cwd: '/tmp' });
  const fresh = (dir, setup) => run(['bash', '-c', `rm -rf ${dir} && mkdir -p ${dir} && cd ${dir} && ${setup}`], { cwd: '/tmp' });
  for (const [i, row] of LIMITS.entries()) {
    const limit = mine.find((l) => l.option === row.option);
    if (!limit) continue;
    const dir = `/tmp/hs2430/${i}`;
    const r = await run(['bash', '-c', `rm -rf ${dir} && mkdir -p ${dir} && cd ${dir} && ${row.setup} && ${row.cmd}`], { cwd: '/tmp' });
    const all = `${row.cmd}: rc=${r.status}\n--- stdout\n${r.stdout}\n--- stderr\n${r.stderr}`;
    assert.equal(r.status, limit.rc, `${row.option} exits ${limit.rc}, as ${FILE} says: ${all}`);
    assert.equal(r.stderr.split('\n').filter(Boolean).length, 1, `${row.option} prints one error line: ${all}`);
    assert.match(r.stderr, new RegExp(limit.case, 'm'), `${row.option} fails the way ${FILE} says (${limit.case}): ${all}`);
    const after = await shell(dir, row.after);
    assert.equal(after.stdout, row.want, `${row.option}: ${row.what}: ${row.after}: rc=${after.status} ${after.stdout}${after.stderr}`);
  }
  for (const [i, row] of USES.entries()) {
    const dir = `/tmp/hs2433/${row.dir ?? i}`;
    const ready = await fresh(dir, row.setup);
    assert.equal(ready.status, 0, `${row.option}: setup ${row.setup}: rc=${ready.status} ${ready.stderr}`);
    const r = await shell(dir, row.cmd);
    const all = `${row.cmd}: rc=${r.status}\n--- stdout\n${r.stdout}\n--- stderr\n${r.stderr}`;
    assert.equal(r.status, 0, `${row.option} exits 0 (homescoop#2433): ${all}`);
    assert.equal(r.stderr, '', `${row.option} prints nothing on stderr (homescoop#2433): ${all}`);
    const after = await shell(dir, row.after);
    const seen = `${row.after}: rc=${after.status} ${after.stdout}${after.stderr}`;
    assert.equal(after.status, 0, `${row.option}: ${row.what} (homescoop#2433): ${seen}`);
    if (row.check) row.check(assert, after.stdout, seen);
    else assert.equal(after.stdout, row.want, `${row.option}: ${row.what} (homescoop#2433): ${seen}`);
  }
  const dir = '/tmp/hs2433/nod';
  const ready = await fresh(dir, 'seq 2000 > in');
  assert.equal(ready.status, 0, `sort --compress-program=cat: setup: rc=${ready.status} ${ready.stderr}`);
  const r = await shell(dir, 'sort -S 1 --compress-program=cat -o out in');
  const all = `sort -S 1 --compress-program=cat: rc=${r.status}\n--- stderr\n${r.stderr}`;
  assert.equal(r.status, 2, `sort --compress-program=cat, which has no -d, fails when sort reads a temp file back (homescoop#2433): ${all}`);
  assert.match(r.stderr, /invalid option -- 'd'/, `cat -d runs, and refuses -d (homescoop#2433): ${all}`);
  assert.match(r.stderr, /'cat' \[-d\] terminated abnormally/, `sort sees cat -d fail (homescoop#2433): ${all}`);
  assert.doesNotMatch(r.stderr, /could not run compress program/, `sort ran cat (homescoop#2433): ${all}`);
  console.log(`limits: ${LIMITS.map((r) => r.option).join(', ')} checked against ${FILE}; ${USES.map((r) => r.option).join(', ')} work`);
}
