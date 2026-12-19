export default async function (ctx) {
  const { run, assert } = ctx;
  const sh = (cmd) => run(['bash', '-c', cmd], { cwd: '/tmp' });
  const out = async (cmd) => {
    const r = await sh(cmd);
    assert.equal(r.status, 0, `${cmd}: rc ${r.status} ${r.stderr}`);
    return r.stdout;
  };
  const clean = (await out('env -i FOO=1 env')).split('\n').filter(Boolean);
  for (const bogus of ['USER=web_user', 'LOGNAME=web_user', 'PATH=/', 'HOME=/home/web_user', 'PWD=/', '_=env']) {
    assert.ok(!clean.includes(bogus), `env -i FOO=1 env adds Emscripten's default ${bogus} (homescoop#612): ${JSON.stringify(clean)}`);
  }
  assert.ok(clean.includes('FOO=1'), JSON.stringify(clean));
  assert.ok(!clean.some((l) => l.startsWith('LANG=')), `env -i adds a LANG: ${JSON.stringify(clean)}`);
  const unset = await sh('env -u HOME printenv HOME');
  assert.deepEqual([unset.status, unset.stdout], [1, ''], `env -u HOME leaves no HOME: ${JSON.stringify(unset)}`);
  assert.ok((await out('env -i HOME=/root env')).split('\n').includes('HOME=/root'), 'env -i HOME=/root keeps that HOME');

  const rows = [
    ['date -u -d @0', 'Thu Jan  1 00:00:00 UTC 1970\n'],
    ['TZ=UTC0 date -d @0 +%Z%z', 'UTC+0000\n'],
    ['TZ=JST-9 date -d @0 +%H%Z', '09JST\n'],
    ['TZ=EST5EDT date -d @0 +%Z%z', 'EST-0500\n'],
    ['TZ=EST5EDT date -d @1720000000 +%Z%z', 'EDT-0400\n'],
    ["TZ='<+0330>-3:30' date -d @0 '+%Z %z %H:%M'", '+0330 +0330 03:30\n'],
    ["TZ=EST5EDT date -d '2026-07-01 12:00' +%s", '1782921600\n'],
    ["TZ=EST5EDT date -d '2026-01-15 12:00' +%s", '1768496400\n'],
    ["TZ=America/New_York date -d @0 '+%Z %z'", 'EST -0500\n'],
    ["TZ=Europe/Berlin date -d @1720000000 '+%z %H'", '+0200 11\n'],
    ["TZ=Nowhere/Bogus date -d @0 '+%Z %H'", 'UTC 00\n'],
    ['TZ= date -d @0 +%Z%H', 'UTC00\n'],
    ["TZ='AEST-10AEDT,M10.1.0,M4.1.0/3' date -d @1720000000 '+%Z %z'", 'AEST +1000\n'],
    ["TZ='AEST-10AEDT,M10.1.0,M4.1.0/3' date -d @1735000000 '+%Z %z'", 'AEDT +1100\n'],
    ["TZ='AEST-10AEDT,M10.1.0,M4.1.0/3' date -d '2024-01-15 12:00' +%s", '1705280400\n'],
    ["TZ=:Europe/Berlin date -d @1720000000 '+%Z %z'", 'CEST +0200\n'],
    ['TZ=:Asia/Tokyo date -d @0 +%H%Z', '09JST\n'],
    ["TZ=Australia/Sydney date -d '2024-01-15 12:00' '+%s %Z'", '1705280400 AEDT\n'],
    ["TZ=Australia/Sydney date -d '2024-07-15 12:00' '+%s %Z'", '1721008800 AEST\n'],
    ["TZ=Europe/London date -d '2024-07-01 12:00' '+%s %Z'", '1719831600 BST\n'],
    ["TZ=Europe/Berlin date -d '1900-01-15 12:00' +%Z", 'CET\n'],
    ["TZ=Europe/Berlin date -d '2400-07-01 12:00' +%Z", 'CEST\n'],
    [`TZ=UTC0 date -d 'TZ="America/New_York" 2026-07-15 08:00' '+%H:%M %Z'`, '12:00 UTC\n'],
    [`TZ=Asia/Tokyo date -d 'TZ="Europe/Berlin" 2026-07-15 14:00' '+%H:%M %Z'`, '21:00 JST\n'],
    [`TZ=EST5EDT date -d 'TZ="JST-9" 2026-07-15 21:00' +%s`, '1784116800\n'],
    ["TZ=Europe/Berlin touch -d '2026-07-15 14:00' /tmp/tzb && stat -c %Y /tmp/tzb", '1784116800\n'],
  ];
  for (const [cmd, want] of rows) assert.equal(await out(cmd), want, `${cmd} (homescoop#535)`);
  for (const cmd of ["TZ=America/New_York date -d '2026-03-08 02:30'", "TZ=EST5EDT date -d '2026-03-08 02:30'"]) {
    const gap = await sh(cmd);
    assert.equal(gap.status, 1, `${cmd} is in the DST gap, which GNU date rejects: rc ${gap.status} ${gap.stdout}`);
    assert.match(gap.stderr, /invalid date/, `${cmd}: ${gap.stderr}`);
  }
  assert.equal((await sh('test -e /etc/localtime || test -L /etc/localtime')).status, 1, 'the unset-TZ rows below need a root without /etc/localtime (localtime.mjs has the rows with one)');
  const unsetRows = [
    ['env -u TZ date -d @0', 'Thu Jan  1 00:00:00 UTC 1970\n'],
    ['env -u TZ date -d @0 +%Z%z', 'UTC+0000\n'],
    ['env -u TZ date -d @1720000000 +%H%Z', '09UTC\n'],
    ["env -u TZ date -d '1970-01-02 00:00' +%s", '86400\n'],
    ["env -u TZ touch -d '2026-01-15 10:00' /tmp/tzu && TZ=UTC0 ls -l --time-style=+%H:%M /tmp/tzu | cut -d' ' -f6", '10:00\n'],
    ['export TZ=JST-9; date -d @0 +%H%Z; unset TZ; date -d @0 +%H%Z', '09JST\n00UTC\n'],
  ];
  for (const [cmd, want] of unsetRows) assert.equal(await out(cmd), want, `${cmd}: with TZ unset and no /etc/localtime the zone is UTC, named UTC, as GNU date prints it on a Linux host without /etc/localtime, whatever the browser's zone (homescoop#1626, homescoop#1993)`);
  if (typeof ctx.page?.send === 'function') {
    await ctx.page.send('Emulation.setTimezoneOverride', { timezoneId: 'America/New_York' });
    try {
      const seen = await ctx.page.evaluate(async () => {
        const url = URL.createObjectURL(new Blob(['postMessage(Intl.DateTimeFormat().resolvedOptions().timeZone)'], { type: 'text/javascript' }));
        const worker = new Worker(url);
        const zone = await new Promise((done) => {
          worker.onmessage = (e) => done(e.data);
        });
        worker.terminate();
        URL.revokeObjectURL(url);
        return [Intl.DateTimeFormat().resolvedOptions().timeZone, zone];
      });
      assert.deepEqual(seen, ['America/New_York', 'America/New_York'], 'the browser zone override reaches the page and its workers');
      for (const [cmd, want] of unsetRows) assert.equal(await out(cmd), want, `${cmd}, the browser at America/New_York: an unset TZ never takes the browser's zone (homescoop#1626)`);
    } finally {
      await ctx.page.send('Emulation.setTimezoneOverride', { timezoneId: '' });
    }
  } else {
    console.log('env-tz: no ctx.page.send, so the unset-TZ rows ran with the browser at its own zone only');
  }
  const abbr = [
    ['Asia/Tokyo', 0, 'JST +0900'],
    ['Europe/London', 1735000000, 'GMT +0000'],
    ['Europe/London', 1720000000, 'BST +0100'],
    ['Europe/Dublin', 1735000000, 'GMT +0000'],
    ['Europe/Dublin', 1720000000, 'IST +0100'],
    ['Europe/Berlin', 1735000000, 'CET +0100'],
    ['Europe/Berlin', 1720000000, 'CEST +0200'],
    ['Europe/Moscow', 1720000000, 'MSK +0300'],
    ['Australia/Sydney', 1720000000, 'AEST +1000'],
    ['Australia/Sydney', 1735000000, 'AEDT +1100'],
    ['Pacific/Auckland', 1735000000, 'NZDT +1300'],
    ['Asia/Kolkata', 1720000000, 'IST +0530'],
    ['Asia/Shanghai', 1720000000, 'CST +0800'],
    ['Africa/Johannesburg', 1720000000, 'SAST +0200'],
    ['Africa/Abidjan', 0, 'GMT +0000'],
    ['America/Adak', 1720000000, 'HDT -0900'],
    ['America/St_Johns', 1735000000, 'NST -0330'],
    ['America/Los_Angeles', 1720000000, 'PDT -0700'],
    ['Etc/GMT', 0, 'GMT +0000'],
    ['UTC', 0, 'UTC +0000'],
    ['Asia/Dubai', 0, '+04 +0400'],
    ['Asia/Kathmandu', 1720000000, '+0545 +0545'],
    ['America/Sao_Paulo', 1720000000, '-03 -0300'],
    ['Etc/GMT-9', 0, '+09 +0900'],
    ['Europe/Kaliningrad', 1325376000, '+03 +0300'],
    ['Europe/Kaliningrad', 1310000000, '+03 +0300'],
    ['Europe/Kaliningrad', 1720000000, 'EET +0200'],
    ['Asia/Famagusta', 1500120000, '+03 +0300'],
    ['Atlantic/Azores', 1720000000, '+00 +0000'],
    ['America/Scoresbysund', 1720000000, '-01 -0100'],
    ['Atlantic/Reykjavik', 1720000000, 'GMT +0000'],
  ];
  for (const [zone, t, want] of abbr) {
    const cmd = `TZ=${zone} date -d @${t} '+%Z %z'`;
    assert.equal(await out(cmd), `${want}\n`, `${cmd}: %Z is the tz database's abbreviation, as GNU date with glibc prints it, and a number only where the database has none (homescoop#1417)`);
  }
  assert.equal(await out("TZ=EST5EDT touch -d '2026-01-15 10:00' /tmp/tzf && TZ=UTC0 ls -l --time-style=+%H:%M /tmp/tzf | cut -d' ' -f6"), '15:00\n', 'touch -d reads its time in TZ');
  console.log('env-tz: env -i and env -u leave only what they say (no web_user/PATH=/ defaults); date, touch and ls honour TZ: POSIX rules (EST5EDT, JST-9, UTC0, <+0330>-3:30) with US DST rules by default, IANA names (America/New_York, Europe/Berlin) with the tz database abbreviations (JST, GMT/BST, IST, CET/CEST, AEST/AEDT, +04 where it has none), southern-hemisphere rules, :Zone, TZ="…" inside date -d, DST gaps are invalid dates; an unknown or empty TZ is UTC (named UTC), so is an unset one without /etc/localtime, date -u is UTC');
}
