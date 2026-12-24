const ISO = '%Y-%m-%dT%H:%M:%SZ';
const BROKEN = '["a",1,2,3,4,5,6,7]';

const ROWS = [
  { why: 'jq.test: strftime of a broken-down time', args: ['-c', `strftime("${ISO}")`], stdin: '[2015,2,5,23,51,47,4,63]', out: '"2015-03-05T23:51:47Z"' },
  { why: 'jq.test: strftime with day and month names', args: ['-c', 'strftime("%A, %B %d, %Y")'], stdin: '1435677542.822351', out: '"Tuesday, June 30, 2015"' },
  { why: 'jq.test: strftime of year, month and day only', args: ['-c', `strftime("${ISO}")`], stdin: '[2024,2,15]', out: '"2024-03-15T00:00:00Z"' },
  { why: 'jq.test: mktime', args: ['-c', 'mktime'], stdin: '[2024,8,21]', out: '1726876800' },
  { why: 'jq.test: gmtime', args: ['-c', 'gmtime'], stdin: '1425599507', out: '[2015,2,5,23,51,47,4,63]' },
  { why: 'jq.test: gmtime keeps the fraction', args: ['-c', 'gmtime[5]'], stdin: '1425599507.25', out: '47.25' },
  { why: 'jq.test: strftime of a bad broken-down time', args: ['-c', `try strftime("${ISO}") catch .`], stdin: BROKEN, out: '"strftime/1 requires parsed datetime inputs"' },
  { why: 'jq.test: strflocaltime of a bad broken-down time', args: ['-c', `try strflocaltime("${ISO}") catch .`], stdin: BROKEN, out: '"strflocaltime/1 requires parsed datetime inputs"' },
  { why: 'jq.test: mktime of a bad broken-down time', args: ['-c', 'try mktime catch .'], stdin: BROKEN, out: '"mktime requires parsed datetime inputs"' },
  { why: 'jq.test: strptime and mktime', args: ['-c', `[strptime("${ISO}")|(.,mktime)]`], stdin: '"2015-03-05T23:51:47Z"', out: '[[2015,2,5,23,51,47,4,63],1425599507]' },
  {
    why: 'jq.test: 67 years of days through mktime, strftime and strptime',
    args: ['-c', `last(range(365 * 67)|("1970-03-01T01:02:03Z"|strptime("${ISO}")|mktime) + (86400 * .)|strftime("${ISO}")|strptime("${ISO}"))`],
    stdin: 'null',
    out: '[2037,1,11,1,2,3,3,41]',
  },
  { why: 'manual: todate and fromdate', args: ['-c', '[todate, (todate|fromdate)]'], stdin: '1425599621', out: '["2015-03-05T23:53:41Z",1425599621]' },
  { why: 'a leap day, its weekday and day of the year', args: ['-c', '"2024-02-29"|strptime("%Y-%m-%d")'], stdin: 'null', out: '[2024,1,29,0,0,0,4,59]' },
  { why: 'shtest: strftime is UTC whatever TZ says', tz: 'Europe/Paris', args: ['-r', 'strftime("%F %T %z")'], stdin: '1731627341', out: '2024-11-14 23:35:41 +0000' },
  { why: 'shtest: strftime names its zone', tz: 'Europe/Paris', args: ['-r', 'strftime("%F %T %z %Z")'], stdin: '1731627341', out: '2024-11-14 23:35:41 +0000 UTC' },
  { why: 'strftime of a day past the end of its month', args: ['-r', 'strftime("%F %A %j")'], stdin: '[2024,1,30,25,0,0,0,0]', out: '2024-03-02 Saturday 062' },
  { why: 'shtest: strflocaltime in another time zone', tz: 'JST-9', args: ['-r', 'strflocaltime("%F %T %z %Z")'], stdin: '1731627341', out: '2024-11-15 08:35:41 +0900 JST' },
  { why: 'shtest: localtime | mktime in another time zone', tz: 'Europe/Paris', args: ['-r', 'localtime|mktime'], stdin: '1731627341', out: '1731630941' },
  ...[
    ['UTC', '2024-07-01 12:34:56 +0000 UTC'],
    ['Europe/Paris', '2024-07-01 14:34:56 +0200 CEST'],
    ['America/New_York', '2024-07-01 08:34:56 -0400 EDT'],
    ['Asia/Kolkata', '2024-07-01 18:04:56 +0530 IST'],
    ['', '2024-07-01 12:34:56 +0000 UTC'],
  ].map(([tz, out]) => ({ why: `strflocaltime with %z and %Z, TZ='${tz}'`, tz, args: ['-r', 'strflocaltime("%F %T %z %Z")'], stdin: '1719837296', out })),
  { why: 'strflocaltime("%Z") of 0 on its own', tz: 'Europe/Paris', args: ['-r', 'strflocaltime("%Z")'], stdin: '0', out: 'CET' },
];

export default async function (ctx) {
  const { run, assert } = ctx;
  for (const row of ROWS) {
    const r = await run(['jq', ...row.args], { stdin: `${row.stdin}\n`, ...(row.tz !== undefined && { env: { TZ: row.tz } }) });
    assert.equal(r.stdout, `${row.out}\n`, `${row.why}: stdout (stderr ${JSON.stringify(r.stderr)})`);
    assert.equal(r.stderr, '', `${row.why}: stderr`);
    assert.equal(r.status, 0, `${row.why}: rc`);
  }
  console.log(`dates: ${ROWS.length} rows match upstream jq: strftime, strptime, mktime, gmtime, todate, fromdate, localtime and strflocaltime`);
}
