import { readFileSync } from 'node:fs';

export const build = { asyncify: true };

const FUNCTIONS = ['pselect', 'ppoll'];
const IDLE_MS = 3000;
const DEADLINE_MS = 180000;

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

async function deadline(promise, what) {
  let timer;
  const late = new Promise((_, no) => {
    timer = setTimeout(() => no(new Error(`${what}: no answer after ${DEADLINE_MS} ms`)), DEADLINE_MS);
  });
  try {
    return await Promise.race([promise, late]);
  } finally {
    clearTimeout(timer);
  }
}

function linux(timeout, when, descriptor, mask) {
  const quiet = 'handled=0 pending=1 total=1';
  if (descriptor === 'ready') return `1 ${quiet} helper=no`;
  const seen = mask === 'open' && (when === 'before' || (when === 'during' && timeout !== 'zero'));
  if (seen) return '-1 EINTR handled=1 pending=0 total=1 helper=no';
  if (timeout === 'zero') return `0 ${quiet} helper=no`;
  return `${descriptor === 'empty' ? '1' : '-1 EINTR'} ${quiet} helper=yes`;
}

function expected(baseline) {
  const lines = [];
  for (const f of FUNCTIONS)
    for (const mask of ['open', 'shut'])
      for (const timeout of ['forever', 'zero', 'long'])
        for (const when of ['before', 'during', 'after'])
          for (const descriptor of ['empty', 'ready', 'none']) {
            const missed = baseline && timeout === 'forever' && mask === 'open' && descriptor === 'empty' && when !== 'after';
            lines.push(`${f} ${timeout} ${when} ${descriptor} ${mask}: ${missed ? '1 handled=0 pending=1 total=1 helper=yes' : linux(timeout, when, descriptor, mask)}`);
          }
  for (const f of FUNCTIONS)
    lines.push(
      `${f} forever held by the call's mask: ${baseline ? '-1 EINTR total=1 helper=no' : '1 total=1 helper=yes'}`,
      `${f} long held by the call's mask: 1 total=1 helper=yes`,
      `${f} forever no mask, process open: -1 EINTR handled=1 total=1 helper=no`,
      `${f} forever no mask, process shut: 1 handled=0 total=1 helper=yes`,
    );
  for (const f of FUNCTIONS) lines.push(`${f} 250 ms empty, no signal: 0 waited=1`, `${f} 250 ms none, no signal: 0 waited=1`);
  lines.push(
    'pselect forever, all ready: 16 read=8 write=8 handled=0',
    'ppoll forever, all ready: 16 read=8 write=8 handled=0',
    'pselect forever, one of 8 ready: 1 it=1 handled=0',
    'ppoll zero, empty, then the pending signal: -1 EINTR handled=1',
    'ppoll forever, closed descriptor: 1 nval=1',
    'pselect forever, closed descriptor: -1 EBADF',
    'pselect race: rounds=40 odd=0 lost bytes=0 lost signals=0',
    'ppoll race: rounds=40 odd=0 lost bytes=0 lost signals=0',
    'r48 done',
  );
  return lines;
}

async function ticks({ run, assert }, pid) {
  const r = await run(['bash', '-c', `read -r line < /proc/${pid}/stat && echo "$line"`], { cwd: '/tmp' });
  assert.equal(r.status, 0, `/proc/${pid}/stat: ${r.stdout}${r.stderr}`);
  const fields = r.stdout.trim().replace(/^.*\) /, '').split(' ');
  return { state: fields[0], busy: Number(fields[11]) + Number(fields[12]) };
}

async function idle(ctx, name) {
  const { run, assert, kernel } = ctx;
  await kernel.writeFile('/tmp/r48.idle', '');
  const waiting = run(['r48', 'idle', name], { cwd: '/tmp' });
  let pid = 0;
  for (let i = 0; i < 300 && !pid; i++) {
    await pause(100);
    pid = Number((await run(['bash', '-c', 'cat /tmp/r48.idle'], { cwd: '/tmp' })).stdout.trim());
  }
  assert.ok(pid > 0, `${name}: the idle program never wrote its pid`);
  await pause(1000);
  const before = await ticks(ctx, pid);
  const cpu = process.cpuUsage();
  await pause(IDLE_MS);
  const used = process.cpuUsage(cpu);
  const after = await ticks(ctx, pid);
  const host = (used.user + used.system) / 1000;
  await run(['bash', '-c', `kill -USR1 ${pid}`], { cwd: '/tmp' });
  const r = await deadline(waiting, `${name} idle, then SIGUSR1`);
  assert.equal(r.stdout.trim(), `${name} idle: -1 EINTR handled=1`, `${r.stdout}${r.stderr}`);
  assert.equal(after.busy - before.busy, 0, `${name}: ${after.busy - before.busy} ticks of CPU time while it waited ${IDLE_MS} ms`);
  assert.ok(host < IDLE_MS / 5, `${name}: the whole kernel process used ${host} ms of CPU in ${IDLE_MS} ms of waiting`);
  return `${name}: state ${after.state}, 0 ticks, ${host.toFixed(0)} ms for the whole host process in ${IDLE_MS} ms`;
}

export default async function (ctx) {
  const { assert, run, variant, kernelVersion, wasm } = ctx;
  const baseline = process.env.R48_BASELINE === '1';
  const sections = WebAssembly.Module.customSections(new WebAssembly.Module(readFileSync(wasm)), 'slicc.libc');
  assert.equal(sections.length, 1, `${wasm}: ${sections.length} slicc.libc sections`);
  const marker = Buffer.from(sections[0]).toString('utf8');
  if (baseline) assert.equal(marker, 'wasix-sysroot 2025.9.30-47');
  else {
    assert.match(marker, /^wasix-sysroot 2025\.9\.30-\d+$/, `slicc.libc: ${JSON.stringify(marker)}`);
    assert.ok(Number(marker.split('-').pop()) >= 48, marker);
  }
  const r = await deadline(run(['r48'], { cwd: '/tmp' }), 'r48');
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  const got = r.stdout.trimEnd().split('\n');
  const want = expected(baseline);
  const wrong = want.flatMap((w, i) => (got[i] === w ? [] : [`want ${w}\n got ${got[i]}`]));
  assert.deepEqual(wrong, [], wrong.join('\n'));
  assert.equal(got.length, want.length, r.stdout);
  console.log(`slicc.libc: ${marker}; ${r.stderr.trim().split('\n').join('; ')}`);
  if (baseline) {
    console.log(`r48 baseline (${variant}, slicc-kernel ${kernelVersion}): with a NULL timeout and an empty pipe, pselect and ppoll wait until the helper writes a byte and leave the unblocked signal pending; ${want.length - 7} other rows match Linux`);
    return;
  }
  const quiet = [];
  for (const name of FUNCTIONS) quiet.push(await idle(ctx, name));
  console.log(`r48 (${variant}, slicc-kernel ${kernelVersion}): ${want.length - 1} rows of pselect and ppoll match Linux: a NULL, a zero and a 20 s timeout; SIGUSR1 before, during and after the call; an empty pipe, a ready pipe and no descriptor; a mask that unblocks it and one that doesn't. Idle: ${quiet.join('; ')}`);
}
