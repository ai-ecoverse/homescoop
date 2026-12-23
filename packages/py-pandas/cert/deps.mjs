import { pyDeps } from '../../../scripts/browser-cert/py-deps.mjs';

const SCRIPT = String.raw`
import json, zoneinfo
import pandas as pd
import tzdata
zoneinfo.reset_tzpath(to=[])
t = pd.Timestamp("2026-12-15 12:00", tz="UTC")
print(json.dumps({"iana": tzdata.IANA_VERSION, "havana": str(t.tz_convert("America/Havana")), "winnipeg": str(t.tz_convert("America/Winnipeg"))}))
`;

export default async function (ctx) {
  const { run, write, assert } = ctx;
  await pyDeps(ctx, { pkg: 'py-pandas' });
  await write('/tmp/pandas_deps.py', SCRIPT);
  const r = await run(['python3', '/tmp/pandas_deps.py'], { cwd: '/tmp' });
  assert.equal(r.status, 0, `rc=${r.status} stderr=${r.stderr}`);
  const out = JSON.parse(r.stdout.trim().split('\n').pop());
  const o = JSON.stringify(out);
  assert.equal(out.havana, '2026-12-15 08:00:00-04:00', o);
  assert.equal(out.winnipeg, '2026-12-15 07:00:00-05:00', o);
  console.log(`pandas converts with the time zones of IANA ${out.iana}: Cuba on UTC-4 and Manitoba on UTC-5 in December 2026`);
}
