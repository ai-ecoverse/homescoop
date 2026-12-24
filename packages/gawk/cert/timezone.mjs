const SCRIPT = `gawk 'BEGIN { t = 1709210096; print strftime("%F %T %z %Z", t), mktime("2024 07 01 12 00 00"), strftime("%H", t, 1) }'`;
const ROWS = [
  ['UTC', '2024-02-29 12:34:56 +0000 UTC 1719835200 12\n'],
  ['Asia/Tokyo', '2024-02-29 21:34:56 +0900 JST 1719802800 12\n'],
  ['America/New_York', '2024-02-29 07:34:56 -0500 EST 1719849600 12\n'],
  ['IST-5:30', '2024-02-29 18:04:56 +0530 IST 1719815400 12\n'],
];

export default async function (ctx) {
  const { run, assert } = ctx;
  for (const [tz, out] of ROWS) {
    const r = await run(['bash', '-c', SCRIPT], { cwd: '/tmp', env: { TZ: tz } });
    assert.deepEqual([r.stdout, r.stderr, r.status], [out, '', 0], `TZ='${tz}': strftime and mktime follow TZ`);
  }
  console.log(`strftime and mktime follow TZ: ${ROWS.map(([tz]) => tz).join(', ')}`);
}
