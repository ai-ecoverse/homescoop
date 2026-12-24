const SCRIPT = `sqlite3 :memory: "select datetime(1709210096, 'unixepoch', 'localtime'), datetime('2024-07-01 12:00:00', 'utc')"`;
const ROWS = [
  ['UTC', '2024-02-29 12:34:56|2024-07-01 12:00:00\n'],
  ['Asia/Tokyo', '2024-02-29 21:34:56|2024-07-01 03:00:00\n'],
  ['America/New_York', '2024-02-29 07:34:56|2024-07-01 16:00:00\n'],
  ['IST-5:30', '2024-02-29 18:04:56|2024-07-01 06:30:00\n'],
];

export default async function (ctx) {
  const { run, assert } = ctx;
  for (const [tz, out] of ROWS) {
    const r = await run(['bash', '-c', SCRIPT], { cwd: '/tmp', env: { TZ: tz } });
    assert.deepEqual([r.stdout, r.stderr, r.status], [out, '', 0], `TZ='${tz}': datetime(..., 'localtime') and 'utc' follow TZ`);
  }
  console.log(`datetime(..., 'localtime') and 'utc' follow TZ: ${ROWS.map(([tz]) => tz).join(', ')}`);
}
