const SCRIPT = `gawk 'BEGIN { t = 1709210096; print strftime("%F %T %z %Z", t), mktime("2024 07 01 12 00 00"), strftime("%H", t, 1) }'`;
const ROWS = [
  ['UTC', '2024-02-29 12:34:56 +0000 UTC 1719835200 12\n'],
  ['Asia/Tokyo', '2024-02-29 21:34:56 +0900 JST 1719802800 12\n'],
  ['America/New_York', '2024-02-29 07:34:56 -0500 EST 1719849600 12\n'],
  ['IST-5:30', '2024-02-29 18:04:56 +0530 IST 1719815400 12\n'],
];
const SKIPPED = [
  ['Europe/Berlin', '2024 03 31 02 30 00', '1711848600 2024-03-31 03:30 +0200'],
  ['CET-1CEST,M3.5.0,M10.5.0/3', '2024 03 31 02 30 00', '1711848600 2024-03-31 03:30 +0200'],
  ['Australia/Lord_Howe', '2024 10 06 02 15 00', '1728143100 2024-10-06 02:45 +1100'],
  ['Europe/Berlin', '2024 03 31 01 59 59', '1711846799 2024-03-31 01:59 +0100'],
  ['Europe/Berlin', '2024 03 31 03 00 00', '1711846800 2024-03-31 03:00 +0200'],
  ['Europe/Berlin', '2024 10 27 02 30 00', '1729992600 2024-10-27 02:30 +0100'],
];
const FLAGGED = [
  ['America/New_York', '2024 11 03 01 30 00 0', '1730615400 2024-11-03 01:30 -0500'],
  ['America/New_York', '2024 11 03 01 30 00 1', '1730611800 2024-11-03 01:30 -0400'],
  ['EST5EDT,M3.2.0,M11.1.0', '2024 11 03 01 30 00 0', '1730615400 2024-11-03 01:30 -0500'],
  ['EST5EDT,M3.2.0,M11.1.0', '2024 11 03 01 30 00 1', '1730611800 2024-11-03 01:30 -0400'],
  ['Europe/Berlin', '2024 10 27 02 30 00 1', '1729989000 2024-10-27 02:30 +0200'],
  ['Europe/Berlin', '2024 07 01 12 00 00 0', '1719831600 2024-07-01 13:00 +0200'],
  ['Europe/Berlin', '2024 01 15 12 00 00 1', '1705312800 2024-01-15 11:00 +0100'],
  ['Europe/Berlin', '2024 03 31 02 30 00 1', '1711845000 2024-03-31 01:30 +0100'],
];

export default async function (ctx) {
  const { run, assert } = ctx;
  for (const [tz, out] of ROWS) {
    const r = await run(['bash', '-c', SCRIPT], { cwd: '/tmp', env: { TZ: tz } });
    assert.deepEqual([r.stdout, r.stderr, r.status], [out, '', 0], `TZ='${tz}': strftime and mktime follow TZ`);
  }
  for (const [tz, time, out] of SKIPPED) {
    const r = await run(['gawk', '-v', `time=${time}`, 'BEGIN { t = mktime(time); print t, strftime("%F %H:%M %z", t) }'], { cwd: '/tmp', env: { TZ: tz } });
    assert.equal(r.stdout, `${out}\n`, `TZ='${tz}': mktime of ${time}, where the clock changes: ${r.stdout}${r.stderr}`);
  }
  for (const [tz, time, out] of FLAGGED) {
    const r = await run(['gawk', '-v', `time=${time}`, 'BEGIN { t = mktime(time); print t, strftime("%F %H:%M %z", t) }'], { cwd: '/tmp', env: { TZ: tz } });
    assert.equal(r.stdout, `${out}\n`, `TZ='${tz}': mktime of ${time}, with the summer time flag: ${r.stdout}${r.stderr}`);
  }
  console.log(`strftime and mktime follow TZ: ${ROWS.map(([tz]) => tz).join(', ')}; a time that the clock skips moves forward; the summer time flag works for names and rules`);
}
