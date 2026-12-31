import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const baseline = process.env.R57_BASELINE === '1';
const unnamed = process.env.R57_UNNAMED === '1';
export const build = { packages: ['@ai-ecoverse/wasm-screen@5.0.4-2'] };
export const kernelOptions = { users: 'enforce' };

const REST = [
  ['pipe, read end', 'ENOTTY'],
  ['pipe, write end', 'ENOTTY'],
  ['file', 'ENOTTY'],
  ['/dev/null', 'ENOTTY'],
  ['closed descriptor', 'EBADF', 'ENOTTY'],
  ['-1', 'EBADF', 'ENOTTY'],
];
const SIZES = [['exact size', null, '/dev/stdin'], ['one byte less', 'ERANGE', 'no end'], ['one byte', 'ERANGE', 'no end'], ['no room', 'ERANGE', 'no end']];
const standard = (name, published) => [['0', name, published('/dev/stdin')], ['1', name, published('/dev/stdout')], ['2', name, published('/dev/stderr')]];
const more = (name) => [['dup(0)', name, 'ENOTTY'], ['0 as 123', name, 'ENOTTY']];
const terminal = (name, opened = name) => [
  ...standard(name, (old) => old),
  ...more(name),
  ['/dev/tty', opened, 'ENOTTY'],
  ...REST,
  ...(unnamed ? [] : [['opened by its name', name, 'ENOTTY'], ...SIZES.map(([size, now, published]) => [size, now ?? name, published])]),
];
const NONE = [
  ...[...standard('ENOTTY', () => ''), ...more('ENOTTY'), ['/dev/tty', 'EBADF'], ...REST].map(([row, now]) => [row, now, '']),
  ...(baseline ? [['opened by its name', ''], ...SIZES.map(([size]) => [size, 'no end'])] : []),
];
const lines = (rows) => [...rows.map(([row, now, published = now]) => `${row}: ${baseline ? published : now}`), 'r57 done'];
const split = (text) => text.trimEnd().split('\n');

function linux(assert) {
  const dir = mkdtempSync(join(tmpdir(), 'r57-linux-'));
  try {
    const options = { cwd: dir, env: { HOME: dir, PATH: process.env.PATH }, stdio: ['ignore', 'pipe', 'inherit'] };
    execFileSync('cc', ['-O2', '-w', fileURLToPath(new URL('r57.c', import.meta.url)), '-o', join(dir, 'r57')]);
    execFileSync('python3', ['-c', 'import os, pty, sys; sys.exit(os.waitstatus_to_exitcode(pty.spawn(["sh", "-c", "tty > name && ./r57 said"])))'], options);
    const name = readFileSync(join(dir, 'name'), 'utf8').trim();
    assert.match(name, /^\/dev\/pts\/\d+$/);
    assert.deepEqual(split(readFileSync(join(dir, 'said'), 'utf8')), lines(terminal(name, '/dev/tty').map(([row, now]) => [row, row === 'one byte less' ? 'ENODEV' : now])), 'on Linux');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export default async function ({ assert, run, pty, kernel, variant, host, kernelVersion }) {
  const said = async (file) => split(new TextDecoder().decode(await kernel.readFile(file)));
  const page = await pty(['r57', '/tmp/page'], { cwd: '/tmp' });
  assert.equal(page.status, 0, page.out);
  assert.deepEqual(await said('/tmp/page'), lines(terminal(unnamed ? 'ENODEV' : '/dev/tty1')), 'on a terminal');

  const none = await run(['bash', '-c', 'true | r57 /tmp/none 2>&1 | cat'], { cwd: '/tmp' });
  assert.equal(none.status, 0, none.stdout + none.stderr);
  assert.deepEqual(await said('/tmp/none'), lines(NONE), 'without a terminal');

  if (!unnamed) {
    const screen = await run(['screen', '-D', '-m', 'r57', '/tmp/screen'], { cwd: '/tmp' });
    assert.equal(screen.status, 0, screen.stdout + screen.stderr);
    assert.deepEqual(await said('/tmp/screen'), lines(terminal('/dev/pts/0')), 'in screen');
  }

  const native = process.platform === 'linux' && variant === 'default' && host === 'sync' && !baseline && !unnamed;
  if (native) linux(assert);
  console.log(`r57${baseline ? ' baseline' : ''} (${variant}, slicc-kernel ${kernelVersion}, ${host} host): ${unnamed ? 'ENODEV on a terminal' : 'on a terminal, in screen'} and without one${native ? '; Linux gives the same answers, apart from its name for /dev/tty and glibc\'s ENODEV for a buffer one byte too small' : ''}`);
}
