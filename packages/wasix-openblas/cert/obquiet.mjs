const SUMMARY = 'obquiet 40 solves, xerbla_array_ 1, 0 bad';

export default async function (ctx) {
  const { run, assert } = ctx;
  assert.equal((await run(['mkdir', '-p', '/home/obquiet'])).status, 0);
  const r = await run(['obquiet-pic'], { cwd: '/home/obquiet' });
  assert.equal(r.status, 0, `rc=${r.status} stdout=${r.stdout} stderr=${r.stderr}`);
  const lines = `${r.stdout}\n${r.stderr}`.split('\n').filter(Boolean);
  assert.ok(lines.includes(SUMMARY), lines.join('\n'));
  const extra = [...new Set(lines.filter((l) => l !== SUMMARY))];
  assert.ok(extra.length === 0, `sgelsd_, cgelsd_ and xerbla_array_ print nothing; got ${JSON.stringify(extra)}`);
  console.log(`${SUMMARY}, nothing else printed`);
}
