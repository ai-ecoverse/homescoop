const SCRIPT = `cd /tmp && printf 'a\\n' > patch-tz && touch -d '2024-01-01 00:00:00' patch-tz && printf -- '--- patch-tz\\t2024-01-01 00:00:00\\n+++ patch-tz\\t2024-02-29 12:34:56\\n@@ -1 +1 @@\\n-a\\n+b\\n' > patch-tz.diff && patch -s -T patch-tz < patch-tz.diff && date -u -r patch-tz '+%F %T' && printf 'a\\n' > patch-tz && touch -d '2024-01-01 00:00:00 UTC' patch-tz && patch -s -Z patch-tz < patch-tz.diff && date -u -r patch-tz '+%F %T'`;
const ROWS = [
  ['UTC', '2024-02-29 12:34:56\n2024-02-29 12:34:56\n'],
  ['Asia/Tokyo', '2024-02-29 03:34:56\n2024-02-29 12:34:56\n'],
  ['America/New_York', '2024-02-29 17:34:56\n2024-02-29 12:34:56\n'],
  ['IST-5:30', '2024-02-29 07:04:56\n2024-02-29 12:34:56\n'],
];

export default async function (ctx) {
  const { run, assert } = ctx;
  for (const [tz, out] of ROWS) {
    const r = await run(['bash', '-c', SCRIPT], { cwd: '/tmp', env: { TZ: tz } });
    assert.deepEqual([r.stdout, r.stderr, r.status], [out, '', 0], `TZ='${tz}': patch -T reads a header's date in TZ, -Z in UTC`);
  }
  console.log(`patch -T reads a header's date in TZ, -Z in UTC: ${ROWS.map(([tz]) => tz).join(', ')}`);
}
