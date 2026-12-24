const LAST = 8640000000000;
const ROWS = [
  { tz: 'env -u TZ', at: `${LAST + 1}` },
  { tz: 'env TZ=Europe/Berlin', at: `${LAST + 1}` },
  { tz: 'env TZ=UTC0', at: `-${LAST + 1}` },
];

export default async function (ctx) {
  const { run, assert } = ctx;
  const date = (tz, at) => run([...tz.split(' '), 'date', '-d', `@${at}`, '+%Y-%m-%d'], { cwd: '/tmp' });
  const last = await date('env TZ=UTC0', LAST);
  assert.deepEqual([last.status, last.stdout, last.stderr], [0, '275760-09-13\n', ''], 'the last second JavaScript has a date for');
  for (const { tz, at } of ROWS) {
    const r = await date(tz, at);
    assert.deepEqual([r.status, r.stdout.trim()], [1, ''], `date refuses a time JavaScript has no date for: ${tz} date -d @${at}`);
    assert.match(r.stderr, /is out of range/, `${tz} date -d @${at}`);
  }
  console.log(`date-range: date prints the last second JavaScript has a date for, and refuses the ones beyond it (${ROWS.map((r) => r.at).join(', ')})`);
}
