import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { Session } from 'node:inspector/promises';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';

const FILES = Number(process.env.FILES ?? 8000);
const PROFILE = process.env.PROFILE === '1';
const NAMES = Array.from({ length: FILES }, (_, i) => `f_${String(i).padStart(5, '0')}`);

function summed({ nodes, samples, timeDeltas }) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const parent = new Map(nodes.flatMap((n) => (n.children ?? []).map((c) => [c, n.id])));
  const name = (n) => `${n.callFrame.functionName || '(anonymous)'}:${n.callFrame.lineNumber + 1}`;
  const self = new Map();
  const total = new Map();
  samples.forEach((id, i) => {
    const us = timeDeltas[i];
    const at = name(byId.get(id));
    self.set(at, (self.get(at) ?? 0) + us);
    const seen = new Set();
    for (let n = id; n !== undefined; n = parent.get(n)) seen.add(name(byId.get(n)));
    for (const s of seen) total.set(s, (total.get(s) ?? 0) + us);
  });
  const top = (m, k) => [...m].sort((a, b) => b[1] - a[1]).slice(0, k).map(([n, us]) => `${n} ${Math.round(us / FILES)}`);
  return { self: top(self, 70), total: top(total, 110) };
}

export default async function steps(ctx) {
  const { run, assert, hostXfer } = ctx;
  const dir = join(hostXfer, 'many');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const n of NAMES) writeFileSync(join(dir, n), `${n}\n`);
  await run(['bash', '-c', 'rm -rf /tmp/gr; mkdir -p /tmp/gr/warm']);
  await run(['bash', '-c', `scp -q -r -o BatchMode=yes sshd.cert.internal:'${dir}/f_0000*' /tmp/gr/warm`]);
  const session = new Session();
  if (PROFILE) {
    session.connect();
    await session.post('Profiler.enable');
    await session.post('Profiler.setSamplingInterval', { interval: 500 });
    await session.post('Profiler.start');
  }
  const [t0, thread, all, loop0] = [performance.now(), process.threadCpuUsage(), process.cpuUsage(), performance.eventLoopUtilization()];
  const r = await run(['bash', '-c', `scp -q -r -o BatchMode=yes sshd.cert.internal:'${dir}' /tmp/gr/bare`]);
  const s = (n) => Math.round(n / 100) / 10;
  const t = process.threadCpuUsage(thread);
  const a = process.cpuUsage(all);
  const took = { wall: s(performance.now() - t0), kernel: s((t.user + t.system) / 1000), all: s((a.user + a.system) / 1000), idle: s(performance.eventLoopUtilization(loop0).idle) };
  assert.equal(r.status, 0, `${r.stdout} ${r.stderr}`);
  if (PROFILE) {
    const { profile } = await session.post('Profiler.stop');
    const { self, total } = summed(profile);
    console.log(`PROFILE self ${self.join('; ')}\nPROFILE total ${total.join('; ')}`);
  }
  const ls = await run(['bash', '-c', 'ls -1 /tmp/gr/bare | wc -l']);
  assert.equal(Number(ls.stdout), FILES);
  rmSync(dir, { recursive: true, force: true });
  console.log(`steps ${JSON.stringify(took)} end`);
  if (globalThis.__walks) console.log(`PROFILE walks ${JSON.stringify(globalThis.__walks)}`);
}
