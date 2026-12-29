import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const build = { asyncify: true };
export const kernelOptions = { users: 'enforce' };

const EINVAL = '-1 Invalid argument';
const fixed = (name) => [
  [`sigaction ${name}, a handler`, EINVAL, '0'],
  [`sigaction ${name}, ignored`, EINVAL, '0'],
  [`sigaction ${name}, default`, EINVAL, '0'],
  [`sigaction ${name}, asked`, '0 default'],
  [`signal ${name}`, 'Invalid argument', 'default before'],
];
const none = (name) => ['a handler', 'ignored', 'default', 'asked'].map((what) => [`sigaction ${name}, ${what}`, EINVAL]).concat([[`signal ${name}`, 'Invalid argument']]);
const ROWS = [
  ...fixed('KILL'),
  ...fixed('STOP'),
  ['sigaction USR1, a handler', '0'],
  ['sigaction USR1, ignored', '0'],
  ['sigaction USR1, default', '0'],
  ['sigaction USR1, asked', '0 default'],
  ['signal USR1', 'default before'],
  ...none('0'),
  ...none('65'),
  ['KILL with a handler asked for', 'ended by 9'],
  ['STOP with a handler asked for', 'stopped by 19'],
  ['_POSIX_SEMAPHORES', 'as sysconf says 1', 'none'],
  ['a semaphore', '0 0 -1 Resource temporarily unavailable'],
];

function linux(assert, want) {
  const dir = mkdtempSync(join(tmpdir(), 'r55-linux-'));
  try {
    const program = join(dir, 'r55');
    execFileSync('cc', ['-O2', '-w', '-pthread', fileURLToPath(new URL('r55.c', import.meta.url)), '-o', program]);
    const out = execFileSync(program, { cwd: dir, env: { HOME: dir, PATH: process.env.PATH }, encoding: 'utf8' });
    assert.deepEqual(out.trimEnd().split('\n'), want, 'on Linux');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export default async function ({ assert, run, variant, host, kernelVersion }) {
  const baseline = process.env.R55_BASELINE === '1';
  const r = await run(['r55'], { cwd: '/tmp' });
  const want = [...ROWS.map(([row, now, published = now]) => `${row}: ${baseline ? published : now}`), 'r55 done'];
  assert.deepEqual(r.stdout.trimEnd().split('\n'), want, r.stderr);
  assert.equal(r.status, 0, r.stderr);
  const native = process.platform === 'linux' && variant === 'default' && host === 'sync' && !baseline;
  if (native) linux(assert, want);
  console.log(`r55${baseline ? ' baseline' : ''} (${variant}, slicc-kernel ${kernelVersion}, ${host} host): ${ROWS.length} rows${native ? '; Linux gives the same answers' : ''}`);
}
