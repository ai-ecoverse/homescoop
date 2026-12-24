const NOTICES = 'node_modules/@ai-ecoverse/wasm-sqlite3/THIRD-PARTY-NOTICES.md';
const DIR = '/tmp/sqlite3-libc';
const ROWS = [
  { why: 'sums, averages and sorting of 5,000 rows', script: `sqlite3 :memory: "create table t(a, b real); with recursive c(i) as (select 1 union all select i + 1 from c where i < 5000) insert into t select (i * 7919) % 5003, i / 7.0 from c; select count(*), min(a), max(a), printf('%.6f', sum(b)), round(avg(b), 6) from t; select group_concat(a) from (select a from t order by a desc limit 5)"`, out: '5000|1|5002|1786071.428571|357.214286\n5002,5001,5000,4999,4998\n' },
  { why: 'dates', script: `sqlite3 :memory: "select datetime(1709210096, 'unixepoch'), strftime('%j %w %W', 1709210096, 'unixepoch'), julianday('2024-02-29')"`, out: '2024-02-29 12:34:56|060 4 09|2460369.5\n' },
  { why: 'math functions', script: `sqlite3 :memory: "select sqrt(2), exp(1), ln(10), pow(2, 0.5), sin(1), 0.1 + 0.2, 1e300 * 10"`, out: '1.4142135623730952|2.7182818284590451|2.3025850929940459|1.4142135623730952|0.84147098480789651|0.30000000000000004|1.0e+301\n' },
];

export default async function (ctx) {
  const { run, read, assert } = ctx;
  const made = await run(['bash', '-c', `rm -rf ${DIR} && mkdir ${DIR}`]);
  assert.equal(made.status, 0, made.stderr);
  for (const { why, script, out } of ROWS) {
    const r = await run(['bash', '-c', script], { cwd: DIR });
    assert.deepEqual([r.stdout, r.stderr, r.status], [out, '', 0], why);
  }
  const heading = /^## (Emscripten \S+)/m.exec(await read(NOTICES))?.[1];
  assert.ok(heading === 'Emscripten 6.0.9', `THIRD-PARTY-NOTICES.md names ${heading}, not 6.0.9`);
  console.log(`${ROWS.map((r) => r.why).join('; ')}; ${heading}`);
}
