import { readFileSync } from 'node:fs';

const here = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
const LIMIT = 1e-10;

export function largestDifference(want, got) {
  if (want.length !== got?.length) return Infinity;
  const scale = Math.max(...want.map(Math.abs));
  return Math.max(...want.map((v, i) => Math.abs(v - got[i]))) / scale;
}

export default async function (ctx) {
  const { run, write, assert } = ctx;
  const want = JSON.parse(here('./calculations.json'));
  await write('/tmp/calculations.py', here('./calculations.py'));
  const r = await run(['python3', '/tmp/calculations.py'], { cwd: '/tmp' });
  assert.equal(r.status, 0, `rc=${r.status} stderr=${r.stderr}`);
  const got = JSON.parse(r.stdout);
  assert.deepEqual(Object.keys(got), Object.keys(want));
  const rows = Object.keys(want).map((k) => [k, largestDifference(want[k], got[k])]);
  for (const [k, d] of rows) console.log(`calculations: ${k}: ${want[k].length} values, largest difference ${d.toExponential(1)}`);
  const bad = rows.filter(([, d]) => !(d <= LIMIT)).map(([k, d]) => `${k} (${d})`);
  assert.ok(bad.length === 0, `differs from scipy 1.18.1-5 on numpy 2.5.4-7 by more than ${LIMIT}: ${bad.join(', ')}`);
}
