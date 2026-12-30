import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLISHED = '@ai-ecoverse/wasix-sysroot@2025.9.30-55';
const STRICT = ['-Wall', '-Wextra', '-Werror'];
const baseline = process.env.R56_BASELINE === '1';
export const build = baseline ? {} : { old: { source: '../cert/r56old', sysroot: PUBLISHED, define: 'R56_OLD' }, side: 'r56-lib', cxx: '../cert/r56', compile: ['-O0', '-O2'].flatMap((level) => [{ source: '../cert/r56quiet', args: [...STRICT, level] }, { source: '../cert/r56decl', args: [...STRICT, level] }, { source: '../cert/r56decl', args: ['-w', level, '-DR56_GNULIB'] }]) };
export const kernelOptions = { users: 'enforce' };

const READING = '0, own side end, peer waits, write works';
const WRITING = '0, own side waits, peer end, write Broken pipe';
const BOTH = '0, own side end, peer end, write Broken pipe';
const REFUSED = '-1 Invalid argument, own side waits, peer waits, write works';
const ROWS = [
  ['0', READING, REFUSED],
  ['1', WRITING, READING],
  ['2', BOTH, WRITING],
  ['3', REFUSED, BOTH],
  ['-1', REFUSED],
  ['SHUT_RD', READING],
  ['SHUT_WR', WRITING],
  ['SHUT_RDWR', BOTH],
  ['SHUT_WR through a pointer', WRITING],
  ['closed descriptor', '-1 Bad file descriptor'],
  ['pipe', '-1 Not a socket'],
];
const OLD = [
  ['old object, its SHUT_RD', READING],
  ['old object, its SHUT_WR', WRITING],
  ['old object, its SHUT_RDWR', BOTH],
  ['old object, 1', READING],
  ['old object, 2', WRITING],
];
const SIDE = [['side module, 1', WRITING]];
const lines = (numbers, rows) => [`SHUT_RD ${numbers[0]}, SHUT_WR ${numbers[1]}, SHUT_RDWR ${numbers[2]}`, ...rows.map(([row, now]) => `${row}: ${now}`), 'r56 done'];

function linux(assert) {
  const dir = mkdtempSync(join(tmpdir(), 'r56-linux-'));
  try {
    const program = join(dir, 'r56');
    const options = { cwd: dir, env: { HOME: dir, PATH: process.env.PATH }, encoding: 'utf8' };
    execFileSync('cc', ['-O2', '-w', fileURLToPath(new URL('r56.c', import.meta.url)), '-o', program]);
    const got = execFileSync(program, options).trimEnd().split('\n').map((line) => line.replace('Socket operation on non-socket', 'Not a socket'));
    assert.deepEqual(got, lines([0, 1, 2], ROWS), 'on Linux');
    execFileSync('c++', ['-O2', fileURLToPath(new URL('r56.cpp', import.meta.url)), '-o', program]);
    execFileSync(program, options);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export default async function ({ assert, run, side, sideImports, variant, host, kernelVersion }) {
  const r = await run(['timeout', '-k', '1', '60', 'r56'], { cwd: '/tmp' });
  const rows = baseline ? ROWS.map(([row, now, published = now]) => [row, published]) : [...ROWS, ...OLD, ...(side ? SIDE : [])];
  assert.deepEqual(r.stdout.trimEnd().split('\n'), lines(baseline ? [1, 2, 3] : [0, 1, 2], rows), r.stderr);
  assert.equal(r.status, 0, r.stderr);
  if (!baseline) {
    const cxx = await run(['r56-cxx'], { cwd: '/tmp' });
    assert.equal(cxx.status, 0, `C++: exit ${cxx.status} ${cxx.stderr}`);
  }
  if (side) {
    const names = sideImports.map((i) => i.name).filter((name) => name.includes('shutdown'));
    assert.deepEqual(names, ['shutdown'], 'a side module imports the symbol that older main programs export, and no other');
  }
  const native = process.platform === 'linux' && variant === 'default' && host === 'sync' && !baseline;
  if (native) linux(assert);
  console.log(`r56${baseline ? ' baseline' : ''} (${variant}, slicc-kernel ${kernelVersion}, ${host} host): ${rows.length} rows${baseline ? '' : ' and C++; the header compiles without warnings, also when shutdown is declared again'}${native ? '; Linux gives the same answers' : ''}`);
}
