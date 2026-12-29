import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';

const FILES = Number(process.env.FILES ?? 8000);
const NAMES = Array.from({ length: FILES }, (_, i) => `f_${String(i).padStart(5, '0')}`);
const LOOP = 'while kill -0 $pid 2>/dev/null; do for s in /proc/[0-9]*/status; do while read -r k v u; do :; done < $s 2>/dev/null; done; done;';

export default async function steps(ctx) {
  const { run, assert, hostXfer } = ctx;
  const dir = join(hostXfer, 'many');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const n of NAMES) writeFileSync(join(dir, n), `${n}\n`);
  await run(['bash', '-c', 'rm -rf /tmp/gr; mkdir -p /tmp/gr']);
  const took = {};
  for (const [name, loop] of [['warm', ''], ['bare', ''], ['looped', LOOP]]) {
    const from = name === 'warm' ? `${dir}/f_0000*` : dir;
    const cmd = `scp -q -r -o BatchMode=yes sshd.cert.internal:'${from}' /tmp/gr/${name}`;
    if (name === 'warm') await run(['bash', '-c', 'mkdir /tmp/gr/warm']);
    const [t0, thread, all, loop0] = [performance.now(), process.threadCpuUsage(), process.cpuUsage(), performance.eventLoopUtilization()];
    const r = await run(['bash', '-c', `${cmd} & pid=$!; ${loop} wait $pid`]);
    const s = (n) => Math.round(n / 100) / 10;
    const t = process.threadCpuUsage(thread);
    const a = process.cpuUsage(all);
    const elu = performance.eventLoopUtilization(loop0);
    assert.equal(r.status, 0, `${name}: ${r.stdout} ${r.stderr}`);
    took[name] = { wall: s(performance.now() - t0), kernel: s((t.user + t.system) / 1000), all: s((a.user + a.system) / 1000), idle: s(elu.idle) };
    const ls = await run(['bash', '-c', `ls -1 /tmp/gr/${name} | wc -l`]);
    if (name !== 'warm') assert.equal(Number(ls.stdout), FILES);
  }
  rmSync(dir, { recursive: true, force: true });
  console.log(`steps ${JSON.stringify(took)} end`);
}
