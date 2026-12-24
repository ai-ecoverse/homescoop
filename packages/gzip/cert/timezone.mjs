const SCRIPT = `cd /tmp && rm -f gzip-tz* && echo x > gzip-tz && touch -d '2024-02-29 12:34:56 UTC' gzip-tz && gzip gzip-tz && gzip -lv gzip-tz.gz | { read -r l; read -r a b c d e f; echo "$c $d $e"; }`;
const ROWS = [
  ['UTC', 'Feb 29 12:34\n'],
  ['Asia/Tokyo', 'Feb 29 21:34\n'],
  ['America/New_York', 'Feb 29 07:34\n'],
  ['IST-5:30', 'Feb 29 18:04\n'],
];

export default async function (ctx) {
  const { run, assert } = ctx;
  for (const [tz, out] of ROWS) {
    const r = await run(['bash', '-c', SCRIPT], { cwd: '/tmp', env: { TZ: tz } });
    assert.deepEqual([r.stdout, r.stderr, r.status], [out, '', 0], `TZ='${tz}': gzip -lv shows the date in TZ`);
  }
  console.log(`gzip -lv shows the date in TZ: ${ROWS.map(([tz]) => tz).join(', ')}`);
}
