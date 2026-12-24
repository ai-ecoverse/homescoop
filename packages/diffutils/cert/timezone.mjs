const DIR = '/tmp/diff-tz';
const ROWS = [
  ['UTC', '2024-02-29 12:34:56.123000000 +0000', '2024-07-01 12:34:56.000000000 +0000'],
  ['Asia/Tokyo', '2024-02-29 21:34:56.123000000 +0900', '2024-07-01 21:34:56.000000000 +0900'],
  ['America/New_York', '2024-02-29 07:34:56.123000000 -0500', '2024-07-01 08:34:56.000000000 -0400'],
  [':Australia/Sydney', '2024-02-29 23:34:56.123000000 +1100', '2024-07-01 22:34:56.000000000 +1000'],
  ['IST-5:30', '2024-02-29 18:04:56.123000000 +0530', '2024-07-01 18:04:56.000000000 +0530'],
  ['EST5EDT,M3.2.0,M11.1.0', '2024-02-29 07:34:56.123000000 -0500', '2024-07-01 08:34:56.000000000 -0400'],
  ['', '2024-02-29 12:34:56.123000000 +0000', '2024-07-01 12:34:56.000000000 +0000'],
];

export default async function (ctx) {
  const { run, assert } = ctx;
  const sh = async (script, env = {}) => {
    const r = await run(['bash', '-c', script], { cwd: '/tmp', env });
    return [r.stdout, r.stderr, r.status];
  };
  assert.deepEqual(await sh(`rm -rf ${DIR} && mkdir ${DIR} && cd ${DIR} && echo 1 > a && echo 2 > b && touch -d '2024-02-29 12:34:56.123 UTC' a && touch -d '2024-07-01 12:34:56 UTC' b`), ['', '', 0], 'the fixture');
  for (const [tz, a, b] of ROWS) {
    assert.deepEqual(await sh(`cd ${DIR} && diff -u a b`, { TZ: tz }), [`--- a\t${a}\n+++ b\t${b}\n@@ -1 +1 @@\n-1\n+2\n`, '', 1], `TZ='${tz}' diff -u`);
  }
  assert.deepEqual(await sh(`cd ${DIR} && diff -c a b | { read -r l; echo "$l"; }`, { TZ: 'Asia/Tokyo', LC_ALL: 'C' }), ['*** a\tThu Feb 29 21:34:56 2024\n', '', 0], 'diff -c');
  const [header] = await sh(`cd ${DIR} && diff -u a b | { read -r l; echo "\${l#*	}"; }; date -r a '+%Y-%m-%d %H:%M:%S.%N %z'`);
  const [diff, date] = header.trimEnd().split('\n');
  assert.equal(diff, date, "without a TZ of one's own, diff and date name the same time");
  console.log(`diff -u and -c show file dates in TZ: ${ROWS.map(([tz]) => tz || 'empty').join(', ')}`);
}
