const probe = `
import * as os from "qjs:os";
const rows = {};
async function inner() { await null; throw new Error("late"); }
async function outer() { await inner(); }
try { await outer(); } catch (e) { rows.trace = e.stack.includes("at async outer"); }
rows.origin = Math.abs(performance.timeOrigin + performance.now() - Date.now()) < 60000;
const d = new Date(0);
d.setDate(NaN);
rows.date = Number.isNaN(d.getTime());
rows.length = ((a, ...[b]) => 0).length;
async function* gen() { await null; }
const it = gen();
rows.settled = 0;
for (let i = 0; i < 4; i++) it.next().then(() => rows.settled++);
await os.sleepAsync(20);
const keys = Array.from({ length: 20000 }, (_, i) => "key" + i);
const map = new Map(keys.map((k, i) => [k, i]));
const json = JSON.parse(JSON.stringify(Object.fromEntries(map)));
rows.keys = map.size === 20000 && keys.every((k, i) => map.get(k) === i && json[k] === i);
const random = Array.from({ length: 1000 }, () => Math.random());
rows.random = new Set(random).size === 1000 && random.every((x) => x >= 0 && x < 1);
rows.first = random[0];
print(JSON.stringify(rows));
`;

export default async function (ctx) {
  const { run, assert } = ctx;
  const once = async () => {
    const r = await run(['qjs', '-m', '-e', probe], { cwd: '/home' });
    assert.equal(r.status, 0, `rc=${r.status} ${r.stdout}${r.stderr}`);
    return JSON.parse(r.stdout);
  };
  const { first, ...rows } = await once();
  assert.deepEqual(rows, { trace: true, origin: true, date: true, length: 1, settled: 4, keys: true, random: true }, `release: ${JSON.stringify(rows)}`);
  assert.notEqual((await once()).first, first, 'release: Math.random() starts elsewhere in each run');
  console.log('release: async callers in stack traces, performance.timeOrigin, Date setters with NaN, function length, a finished async generator; 20,000 keys in a Map and through JSON; Math.random()');
}
