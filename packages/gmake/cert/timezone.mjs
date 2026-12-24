const SCRIPT = `cd /tmp/make-tz && touch -d '2024-02-29 12:34:56 UTC' old && make -pn all | while read -r l; do [[ $l == *'Last modified 2024'* ]] && echo "\${l#\\#  }"; done; :`;
const ROWS = [
  ['UTC', 'Last modified 2024-02-29 12:34:56\n'],
  ['Asia/Tokyo', 'Last modified 2024-02-29 21:34:56\n'],
  ['America/New_York', 'Last modified 2024-02-29 07:34:56\n'],
  ['IST-5:30', 'Last modified 2024-02-29 18:04:56\n'],
];

export default async function (ctx) {
  const { run, write, assert } = ctx;
  await write('tmp/make-tz/Makefile', 'all: old ; @:\n');
  for (const [tz, out] of ROWS) {
    const r = await run(['bash', '-c', SCRIPT], { cwd: '/tmp', env: { TZ: tz } });
    assert.deepEqual([r.stdout, r.stderr, r.status], [out, '', 0], `TZ='${tz}': make --debug=v and make -p show file times in TZ`);
  }
  console.log(`make --debug=v and make -p show file times in TZ: ${ROWS.map(([tz]) => tz).join(', ')}`);
}
