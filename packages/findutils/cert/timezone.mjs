const DIR = '/tmp/find-tz';
const FORMAT = '%f %TY-%Tm-%Td %TH:%TM %Tz\\n';
const ROWS = [
  ['UTC', '2024-02-29 12:34 +0000', '2024-07-01 12:34 +0000'],
  ['Asia/Tokyo', '2024-02-29 21:34 +0900', '2024-07-01 21:34 +0900'],
  ['America/New_York', '2024-02-29 07:34 -0500', '2024-07-01 08:34 -0400'],
  [':Australia/Sydney', '2024-02-29 23:34 +1100', '2024-07-01 22:34 +1000'],
  ['IST-5:30', '2024-02-29 18:04 +0530', '2024-07-01 18:04 +0530'],
  ['', '2024-02-29 12:34 +0000', '2024-07-01 12:34 +0000'],
];

export default async function (ctx) {
  const { run, assert } = ctx;
  const find = async (argv, env) => {
    const r = await run(['find', ...argv], { cwd: DIR, env });
    return [r.stdout, r.stderr, r.status];
  };
  const made = await run(['bash', '-c', `rm -rf ${DIR} && mkdir ${DIR} && cd ${DIR} && touch -d '2024-02-29 12:34:56 UTC' a && touch -d '2024-07-01 12:34:56 UTC' b`], { cwd: '/tmp' });
  assert.deepEqual([made.stdout, made.stderr, made.status], ['', '', 0], 'the fixture');
  for (const [tz, a, b] of ROWS) {
    for (const [name, date] of [['a', a], ['b', b]]) {
      assert.deepEqual(await find([name, '-printf', FORMAT], { TZ: tz }), [`${name} ${date}\n`, '', 0], `TZ='${tz}' find -printf`);
    }
  }
  assert.deepEqual(await find(['a', '-printf', '%t\\n'], { TZ: 'Asia/Tokyo' }), ['Thu Feb 29 21:34:56.0000000000 2024\n', '', 0], 'find -printf %t');
  const [ls] = await find(['a', '-ls'], { TZ: 'Pacific/Kiritimati' });
  assert.match(ls, / Mar +1 +2024 a\n$/, 'find -ls: 1 March in Kiritimati');
  assert.deepEqual(await find(['.', '-type', 'f', '-newermt', '2024-07-01 21:30'], { TZ: 'Asia/Tokyo' }), ['./b\n', '', 0], 'find -newermt takes its date in TZ');
  assert.deepEqual(await find(['.', '-type', 'f', '-newermt', '2024-07-01 21:40'], { TZ: 'Asia/Tokyo' }), ['', '', 0], 'find -newermt takes its date in TZ, five minutes later');
  console.log(`find -printf shows file dates in TZ: ${ROWS.map(([tz]) => tz || 'empty').join(', ')}; so do %t and -ls, and -newermt reads its date in TZ`);
}
