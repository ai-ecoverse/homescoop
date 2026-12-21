import plain from 'node:assert/strict';
import { detached } from './lib/detached.mjs';

export const expected = (line) => line.replace(/^wasi-uv: FAIL /, 'timeout: expected, the row hangs uv on purpose: ');

export const BUDGET_S = 30;

const names = "for d in /proc/[0-9]*; do read -r s < $d/stat 2>/dev/null && echo \"$s\"; done; exit 0";

export function stat (line) {
  const m = /^(\d+) \(([^)]+)\) \S+ (\d+) (\d+) /.exec(line);
  return m && { pid: m[1], comm: m[2], ppid: m[3], pgrp: m[4] };
}

export function grandchild (running, leader) {
  const procs = running.map(stat).filter(Boolean);
  const uvs = procs.filter((p) => p.comm === 'uv');
  return procs.find((p) => /^python3?$/.test(p.comm) && p.pgrp === leader && uvs.some((u) => u.pid === p.ppid && u.pgrp === leader)) || null;
}

export default async function (ctx) {
  const { run, write, assert } = ctx;
  const env = { UV_CONFIG_FILE: '/home/uvt.toml' };
  const uvs = async () => {
    const r = await run(['bash', '-c', names], { cwd: '/home', env });
    return r.stdout.split('\n').filter((l) => / \((uv|python3?)\) /.test(l));
  };
  await write('/home/uvt.toml', 'no-index = true\n');
  const mk = await run(['bash', '-c', 'mkdir -p /home/t'], { cwd: '/home', env });
  assert.equal(mk.status, 0, mk.stderr);
  assert.deepEqual(await uvs(), [], 'no uv or python running before the case');
  const hang = "uv run --no-project python -c 'import time; print(\"hang\", flush=True); time.sleep(600)'";
  const slow = detached({ ...ctx, assert: plain }, { env, root: '/home/t', budgetMs: BUDGET_S * 1000, pollMs: 3000, log: (line) => console.log(expected(line)) });
  const settled = slow(hang, '/home/t').then(() => null, (err) => err);
  let done = false;
  settled.then(() => {
    done = true;
  });
  const job = '/home/t/.uv-detached-1';
  let running = [];
  let out = '';
  let leader = '';
  let python = null;
  while (!done && !python) {
    await new Promise((res) => setTimeout(res, 500));
    const r = await run(['bash', '-c', `p=$(cat ${job}/pid 2>/dev/null); echo "$p"; cat ${job}/out 2>/dev/null; exit 0`], { cwd: '/home', env });
    const lines = r.stdout.split('\n');
    leader = lines[0].trim();
    out = lines.slice(1).join('\n');
    running = await uvs();
    if (/^hang$/m.test(out)) python = grandchild(running, leader);
  }
  assert.match(out, /^hang$/m, `the hung python printed hang before the ${BUDGET_S} s budget ran out: ${JSON.stringify(out)}`);
  assert.ok(python, `python, uv's child in the wrapper's process group ${leader}, runs while the case waits: ${running.join(' | ')}`);
  const err = await settled;
  assert.ok(err && new RegExp(`^wasi-uv: FAIL uv run --no-project python .*: no exit within ${BUDGET_S} s \\(detached, polled; \\d+ s\\)`).test(err.message), `the hung uv run fails at its ${BUDGET_S} s budget: ${err?.message ?? 'it exited'}`);
  let left = await uvs();
  for (let i = 0; i < 10 && left.length; i++) {
    await new Promise((res) => setTimeout(res, 1000));
    left = await uvs();
  }
  assert.deepEqual(left, [], `a timed-out detached uv leaves no uv or python behind (homescoop#1578): ${left.join(' | ')}`);
  const seen = running.map((l) => stat(l)).filter(Boolean).map((p) => `${p.comm} ${p.pid} (parent ${p.ppid}, group ${p.pgrp})`);
  console.log(`timeout: ok: the hung uv run failed at its ${BUDGET_S} s budget as intended, and its process group is gone (running before the kill: ${seen.join(', ')}; python ${python.pid} is uv's child in group ${leader})`);
}
