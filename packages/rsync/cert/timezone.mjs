const SCRIPT = `cd /tmp && rm -rf rsync-tz && mkdir rsync-tz && cd rsync-tz && echo x > f && touch -d '2024-02-29 12:34:56 UTC' f && rsync --list-only f | { read -r a b c d e; echo $c $d; }; rsync -a --out-format=%M f g`;
const ROWS = [
  ['UTC', '2024/02/29 12:34:56\n2024/02/29-12:34:56\n'],
  ['Asia/Tokyo', '2024/02/29 21:34:56\n2024/02/29-21:34:56\n'],
  ['America/New_York', '2024/02/29 07:34:56\n2024/02/29-07:34:56\n'],
  ['IST-5:30', '2024/02/29 18:04:56\n2024/02/29-18:04:56\n'],
];

export default async function (ctx) {
  const { run, assert } = ctx;
  for (const [tz, out] of ROWS) {
    const r = await run(['bash', '-c', SCRIPT], { cwd: '/tmp', env: { TZ: tz } });
    assert.deepEqual([r.stdout, r.stderr, r.status], [out, '', 0], `TZ='${tz}': rsync --list-only and --out-format=%M follow TZ`);
  }
  console.log(`rsync --list-only and --out-format=%M follow TZ: ${ROWS.map(([tz]) => tz).join(', ')}`);
}
