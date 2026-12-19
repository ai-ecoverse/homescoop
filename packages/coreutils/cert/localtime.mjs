export default async function (ctx) {
  const { run, assert } = ctx;
  const sh = (cmd) => run(['bash', '-c', cmd], { cwd: '/tmp' });
  const out = async (cmd) => {
    const r = await sh(cmd);
    assert.equal(r.status, 0, `${cmd}: rc ${r.status} ${r.stderr}`);
    return r.stdout;
  };
  const zoneinfo = '/node_modules/@ai-ecoverse/tzdata/share/zoneinfo';
  assert.equal(await out(`head -c 4 ${zoneinfo}/Europe/Dublin`), 'TZif', `${zoneinfo}/Europe/Dublin is a TZif file (cert/meta.json needs @ai-ecoverse/tzdata)`);
  const madeLink = (await sh('test -e /usr/share/zoneinfo')).status !== 0;
  if (madeLink) await out(`mkdir -p /usr/share && ln -s ${zoneinfo} /usr/share/zoneinfo`);
  const saved = (await sh('test -e /etc/localtime || test -L /etc/localtime')).status === 0;
  if (saved) await out('mv /etc/localtime /etc/localtime.hs1993');
  const why = 'with TZ unset, GNU date on glibc or musl reads /etc/localtime (homescoop#1993)';
  try {
    await out('ln -sf /usr/share/zoneinfo/Europe/Dublin /etc/localtime');
    const dublin = [
      ['env -u TZ date -d @1784116800', 'Wed Jul 15 13:00:00 IST 2026\n'],
      ["env -u TZ date -d @1768478400 '+%H:%M %Z %z'", '12:00 GMT +0000\n'],
      ["env -u TZ date -d @0 '+%H:%M %Z %z'", '01:00 IST +0100\n'],
      ["env -u TZ date -d @-2500000000 '+%Y %Z %::z'", '1890 DMT -00:25:21\n'],
      ["env -u TZ date -d '2026-07-15 13:00' +%s", '1784116800\n'],
      ["env -u TZ date -d '2026-01-15 12:00' +%s", '1768478400\n'],
      [`env -u TZ date -d 'TZ="Asia/Tokyo" 2026-07-15 21:00'`, 'Wed Jul 15 13:00:00 IST 2026\n'],
      ["env -u TZ touch -d '2026-07-15 10:00' /tmp/hs1993 && stat -c %Y /tmp/hs1993 && env -u TZ stat -c %y /tmp/hs1993 && TZ=UTC0 stat -c %y /tmp/hs1993", '1784106000\n2026-07-15 10:00:00.000000000 +0100\n2026-07-15 09:00:00.000000000 +0000\n'],
      ['TZ=:/etc/localtime date -d @1784116800 +%H%Z', '13IST\n'],
      ['TZ=/usr/share/zoneinfo/America/New_York date -d @1784116800 +%H%Z', '08EDT\n'],
      ['TZ=:/usr/share/zoneinfo/Nowhere/Bogus date -d @1784116800 +%H%Z', '12UTC\n'],
      ['TZ=Asia/Tokyo date -d @1784116800 +%H%Z', '21JST\n'],
      ['TZ= date -d @1784116800', 'Wed Jul 15 12:00:00 UTC 2026\n'],
      ["TZ= date -d '2026-07-15 12:00' +%s", '1784116800\n'],
    ];
    for (const [cmd, want] of dublin) assert.equal(await out(cmd), want, `${cmd}, /etc/localtime → Europe/Dublin: ${why}; TZ= (empty) is UTC and a set TZ wins, as upstream`);
    const gap = await sh("env -u TZ date -d '2026-03-29 01:30'");
    assert.equal(gap.status, 1, `env -u TZ date -d '2026-03-29 01:30' is in Dublin's DST gap: rc ${gap.status} ${gap.stdout}`);
    assert.match(gap.stderr, /invalid date/, `DST gap stderr: ${gap.stderr}`);
    const others = [
      ["ln -sf /usr/share/zoneinfo/America/New_York /etc/localtime && env -u TZ date -d @1784116800 '+%H %Z %z'", '08 EDT -0400\n'],
      ["rm -f /etc/localtime && cp /usr/share/zoneinfo/Australia/Sydney /etc/localtime && env -u TZ date -d @1784116800 '+%H %Z %z'", '22 AEST +1000\n'],
      ["printf 'not a zone file\\n' > /etc/localtime && env -u TZ date -d @1784116800 '+%H %Z %z'", '12 UTC +0000\n'],
      ["ln -sf /usr/share/zoneinfo/Nowhere/Bogus /etc/localtime && env -u TZ date -d @1784116800 '+%H %Z %z'", '12 UTC +0000\n'],
      ['rm -f /etc/localtime && env -u TZ date -d @1784116800', 'Wed Jul 15 12:00:00 UTC 2026\n'],
      ["env -u TZ date -d '2026-07-15 12:00' +%s", '1784116800\n'],
      ["env -u TZ touch -d '2026-07-15 10:00' /tmp/hs1993 && stat -c %Y /tmp/hs1993", '1784109600\n'],
    ];
    for (const [cmd, want] of others) assert.equal(await out(cmd), want, `${cmd}: ${why}, a link or a copy, and falls back to UTC when it is missing or not a zone file`);
  } finally {
    await sh('rm -f /etc/localtime /tmp/hs1993');
    if (saved) await sh('mv /etc/localtime.hs1993 /etc/localtime');
    if (madeLink) await sh('rm -f /usr/share/zoneinfo');
  }
  console.log('localtime: with TZ unset, date, touch and stat read /etc/localtime (a link into @ai-ecoverse/tzdata or a copy): Europe/Dublin is IST in summer, GMT in winter, DMT before 1916, its DST gap is an invalid date; TZ=:/etc/localtime and TZ=/path read the file; TZ= is UTC; no /etc/localtime, or one that is not a zone file, is UTC');
}
