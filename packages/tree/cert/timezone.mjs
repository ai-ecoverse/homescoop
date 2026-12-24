const SCRIPT = `rm -rf /tmp/tree-tz && mkdir -p /tmp/tree-tz && cd /tmp/tree-tz && echo x > f && touch -d '2024-02-29 12:34:56 UTC' f && tree -D --timefmt='%F %R' --noreport . | while read -r l; do [[ $l == *2024-*f ]] && l=\${l#*[} && echo "\${l%%]*}"; done; :`;
const ROWS = [
  ['UTC', '2024-02-29 12:34\n'],
  ['Asia/Tokyo', '2024-02-29 21:34\n'],
  ['America/New_York', '2024-02-29 07:34\n'],
  ['IST-5:30', '2024-02-29 18:04\n'],
];

export default async function (ctx) {
  const { run, assert } = ctx;
  for (const [tz, out] of ROWS) {
    const r = await run(['bash', '-c', SCRIPT], { cwd: '/tmp', env: { TZ: tz } });
    assert.deepEqual([r.stdout, r.stderr, r.status], [out, '', 0], `TZ='${tz}': tree -D and --timefmt show dates in TZ`);
  }
  console.log(`tree -D and --timefmt show dates in TZ: ${ROWS.map(([tz]) => tz).join(', ')}`);
}
