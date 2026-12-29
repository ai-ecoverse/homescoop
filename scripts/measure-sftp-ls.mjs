import { spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';

const [tarball, first, last] = process.argv.slice(2);
const STEP = 6;
const BUDGET = 100 * 60 * 1000;
const started = Date.now();
const cert = 'packages/wasix-openssh/cert';

let spec = readFileSync(`${cert}/grow.mjs`, 'utf8');
for (const [from, to] of [
  ['const ROUNDS = 3;', 'const ROUNDS = 1;'],
  ['if (round > 1) continue;', 'continue;'],
]) {
  if (spec.split(from).length !== 2) throw new Error(`grow.mjs has no single ${from}`);
  spec = spec.replace(from, to);
}
writeFileSync(`${cert}/grow-ls.mjs`, spec);

const parts = (v) => v.split('.').map(Number);
const compare = (a, b) => parts(a).map((n, i) => n - parts(b)[i]).find((d) => d) ?? 0;
const times = JSON.parse(spawnSync('npm', ['view', '@ai-ecoverse/slicc-kernel', 'versions', '--json'], { encoding: 'utf8', maxBuffer: 1 << 26 }).stdout);
const versions = times.filter((v) => /^\d+\.\d+\.\d+$/.test(v) && compare(v, first) >= 0 && compare(v, last) <= 0).sort(compare);
console.log(`${versions.length} versions from ${versions[0]} to ${versions.at(-1)}`);

const order = [];
const seconds = new Map();
function measure(index, what = '') {
  const version = versions[index];
  const r = spawnSync('bash', [`${cert}/ci.sh`, '--tarball', tarball, '--kernel', `@ai-ecoverse/slicc-kernel@${version}`, '--only', 'grow-ls.mjs'], { encoding: 'utf8', maxBuffer: 1 << 28, timeout: 15 * 60 * 1000 });
  const s = r.status === 0 ? Number(/seconds \{"ls":\[(\d+)\]/.exec(r.stdout)?.[1]) : NaN;
  if (!(s > 0)) console.log(`${version} failed: ${r.status} ${r.stdout.slice(-1500)} ${r.stderr.slice(-1500)}`);
  order.push(`${version}${what}: ${s > 0 ? `${s} s` : 'failed'}`);
  console.log(`measured ${order.at(-1)} (${Math.round((Date.now() - started) / 1000)} s into the job)`);
  return s;
}

const end = versions.length - 1;
seconds.set(0, measure(0, ' (reference, first)'));
for (let k = 1; k <= 8; k++) seconds.set(Math.round((k * end) / 8), measure(Math.round((k * end) / 8)));

const widest = () => {
  const good = [...seconds].filter(([, s]) => s > 0).sort(([a], [b]) => a - b);
  return good
    .slice(1)
    .map(([b, sb], i) => ({ a: good[i][0], b, gap: Math.abs(sb - good[i][1]) }))
    .map((p) => ({ ...p, untried: Array.from({ length: p.b - p.a - 1 }, (_, i) => p.a + 1 + i).filter((i) => !seconds.has(i)) }))
    .filter((p) => p.gap >= STEP && p.untried.length)
    .sort((p, q) => q.gap - p.gap)[0];
};
for (let p = widest(); p && Date.now() - started < BUDGET; p = widest()) {
  const middle = (p.a + p.b) / 2;
  const next = p.untried.sort((x, y) => Math.abs(x - middle) - Math.abs(y - middle))[0];
  seconds.set(next, measure(next));
}
const open = widest();
const again = measure(0, ' (reference, last)');

const table = ['| slicc-kernel | seconds |', '| --- | --- |', ...[...seconds].sort(([a], [b]) => a - b).map(([i, s]) => `| ${versions[i]} | ${s > 0 ? s : 'failed'} |`), `| ${versions[0]}, again at the end | ${again} |`].join('\n');
console.log(`\nTABLE\n${table}\n\nin the order measured: ${order.join('; ')}\n${open ? `not finished: between ${versions[open.a]} and ${versions[open.b]}` : `every difference of ${STEP} s or more is between neighbouring versions`}`);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${table}\n`);
