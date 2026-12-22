const SCRIPT = String.raw`
import json, datetime, importlib.resources, zoneinfo
zoneinfo.reset_tzpath(to=[])
ber = zoneinfo.ZoneInfo("Europe/Berlin")
kol = zoneinfo.ZoneInfo("Asia/Kolkata")
d = datetime.datetime(2026, 7, 15, 12, 0, tzinfo=ber)
tzif = importlib.resources.files("tzdata.zoneinfo").joinpath("Europe", "Berlin").read_bytes()[:4]
out = {
    "berlin": [str(d.utcoffset()), d.tzname(), str(datetime.datetime(2026, 1, 15, 12, tzinfo=ber).utcoffset())],
    "kolkata": d.astimezone(kol).strftime("%H:%M %Z"),
    "fold": [str(datetime.datetime(2026, 10, 25, 2, 30, fold=f, tzinfo=ber).utcoffset()) for f in (0, 1)],
    "tzif": tzif.decode(),
    "available": "Europe/Berlin" in zoneinfo.available_timezones(),
    "changed": {z: datetime.datetime(2026, 12, 15, 12, tzinfo=datetime.timezone.utc).astimezone(zoneinfo.ZoneInfo(z)).strftime("%H:%M %Z %z") for z in ("America/Havana", "America/Winnipeg")},
}
import tzdata
out["iana"] = tzdata.IANA_VERSION
print(json.dumps(out))
`;

export default async function (ctx) {
  const { run, write, assert } = ctx;
  await write('/tmp/tzdata_use.py', SCRIPT);
  const r = await run(['python3', '/tmp/tzdata_use.py'], { cwd: '/tmp' });
  assert.equal(r.status, 0, `rc=${r.status} stderr=${r.stderr}`);
  const { changed, ...out } = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.deepEqual(changed, {
    'America/Havana': '08:00 CDT -0400',
    'America/Winnipeg': '07:00 EST -0500',
  }, `2026-12-15 12:00 UTC, after Cuba (2026f) and Manitoba (2026e) stopped changing clocks: ${JSON.stringify(changed)}`);
  const [year, release] = ctx.installed[0].homescoop.upstream.split('.');
  const iana = `${year}${String.fromCharCode(96 + Number(release))}`;
  assert.deepEqual(out, {
    berlin: ['2:00:00', 'CEST', '1:00:00'],
    kolkata: '15:30 IST',
    fold: ['2:00:00', '1:00:00'],
    tzif: 'TZif',
    available: true,
    iana,
  });
  console.log('tzdata: Cuba on UTC-4 and Manitoba on UTC-5 in December 2026; zoneinfo with no system tzpath reads Europe/Berlin (CEST/CET) and Asia/Kolkata (IST) from the package, the 2026-10-25 fold 0/1 offsets, the TZif data file, available_timezones');
}
