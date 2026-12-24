const SCRIPT = `cd /tmp && rm -rf tar-tz && mkdir tar-tz && cd tar-tz && echo x > f && touch -d '2024-02-29 12:34:56 UTC' f && tar -cf a.tar f && tar -tvf a.tar | { read -r a b c d e f; echo $d $e; }; tar --mtime='2024-07-01 12:00' -cf b.tar f && tar --utc -tvf b.tar | { read -r a b c d e f; echo $d $e; }`;
const ROWS = [
  ['UTC', '2024-02-29 12:34\n2024-07-01 12:00\n'],
  ['Asia/Tokyo', '2024-02-29 21:34\n2024-07-01 03:00\n'],
  ['America/New_York', '2024-02-29 07:34\n2024-07-01 16:00\n'],
  ['IST-5:30', '2024-02-29 18:04\n2024-07-01 06:30\n'],
];

export default async function (ctx) {
  const { run, assert } = ctx;
  for (const [tz, out] of ROWS) {
    const r = await run(['bash', '-c', SCRIPT], { cwd: '/tmp', env: { TZ: tz } });
    assert.deepEqual([r.stdout, r.stderr, r.status], [out, '', 0], `TZ='${tz}': tar -tv and --mtime follow TZ`);
  }
  console.log(`tar -tv and --mtime follow TZ: ${ROWS.map(([tz]) => tz).join(', ')}`);
}
