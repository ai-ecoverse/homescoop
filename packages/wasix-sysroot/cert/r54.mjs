import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const build = { env: { WASIXCC_LINKER_FLAGS: '--wrap=__wasi_fd_fdstat_get:--wrap=__wasi_poll_oneoff' } };
export const kernelOptions = { users: 'enforce' };

const CALLS = ['poll', 'ppoll', 'ppoll with a mask'];
const EVENTS = ['0', 'POLLIN', 'POLLOUT', 'POLLIN|POLLOUT'];
const ALWAYS = EVENTS;
const ANSWERS = [
  ['empty pipe', '0', '0', '0', '0'],
  ['pipe with a byte', '0', 'POLLIN', '0', 'POLLIN'],
  ['empty pipe, writer gone', 'POLLHUP', 'POLLHUP', 'POLLHUP', 'POLLHUP'],
  ['pipe with a byte, writer gone', 'POLLHUP', 'POLLIN|POLLHUP', 'POLLHUP', 'POLLIN|POLLHUP'],
  ["pipe's write end", '0', '0', 'POLLOUT', 'POLLOUT'],
  ["full pipe's write end", '0', '0', '0', '0'],
  ["pipe's write end, reader gone", 'POLLERR', 'POLLERR', 'POLLOUT|POLLERR', 'POLLOUT|POLLERR'],
  ["FIFO's write end", '0', '0', 'POLLOUT', 'POLLOUT'],
  ["FIFO's write end, reader gone", 'POLLERR', 'POLLERR', 'POLLOUT|POLLERR', 'POLLOUT|POLLERR'],
  ['write-only file', ...ALWAYS],
  ['read-only file', ...ALWAYS],
  ['read-write file', ...ALWAYS],
  ['socket', '0', '0', 'POLLOUT', 'POLLOUT'],
  ['socket with a byte', ...ALWAYS],
  ['socket, peer gone', 'POLLHUP', 'POLLIN|POLLHUP', 'POLLOUT|POLLHUP', 'POLLIN|POLLOUT|POLLHUP'],
  ['socket, peer sends no more', ...ALWAYS],
  ['write-only /dev/null', ...ALWAYS],
  ['closed descriptor', 'POLLNVAL', 'POLLNVAL', 'POLLNVAL', 'POLLNVAL'],
  ['inherited write-only file', ...ALWAYS],
].flatMap(([kind, ...revents]) => revents.map((r, i) => `${kind}, asked for ${EVENTS[i]}: ${r}`));

const WRITING_TO_A_READ_END = new Map([
  ['empty pipe, writer gone, asked for POLLOUT', 'POLLOUT|POLLERR'],
  ['empty pipe, writer gone, asked for POLLIN|POLLOUT', 'POLLERR|POLLHUP'],
  ['pipe with a byte, writer gone, asked for POLLOUT', 'POLLOUT|POLLERR'],
  ['pipe with a byte, writer gone, asked for POLLIN|POLLOUT', 'POLLIN|POLLERR|POLLHUP'],
]);
const DEV_NULL = new Map([
  ['write-only /dev/null, asked for POLLIN', '0'],
  ['write-only /dev/null, asked for POLLIN|POLLOUT', 'POLLOUT'],
]);
const MISSED = CALLS.flatMap((call) =>
  ['before', 'after'].flatMap((where) => [0, 30].map((ms) => `  ${call} ${where} a ready pipe, ${ms} ms: 1 0, other POLLIN`)),
);

const SIGNALS = [
  ...CALLS.flatMap((call) => [`${call} without a timeout, signal: -1 EINTR, handler 1`, `${call} without a timeout, byte later: 1 POLLIN 0`]),
  ...[['pipe with a byte', 'POLLIN'], ["pipe's write end, reader gone", 'POLLERR'], ['write-only file', 'POLLIN'], ['closed descriptor', 'POLLNVAL']].flatMap(([kind, revents]) =>
    ['', ' and an idle pipe'].map((other) => `${kind}${other}, signal pending: 1 ${revents}, handler 0, pending 1`),
  ),
];
const PUBLISHED_SIGNAL = [
  'write-only file and an idle pipe, signal pending: 1 POLLIN, handler 0, pending 1',
  'write-only file and an idle pipe, signal pending: -1 EINTR POLLIN, handler 1, pending 0',
];

const COUNTS = [
  ['socket twice, idle, 0 ms', 0, 1, 2],
  ['socket twice, idle, 50 ms', 0, 1, 2],
  ['socket and pipe twice, idle, 0 ms', 0, 2, 4],
  ['socket twice, readable', 1, 0, 2],
  ['socket and pipe twice, readable', 1, 0, 4],
  ['socket without events, readable, 300 ms', 0, 1, 'often'],
  ['socket twice, peer gone', 2, 1, 4],
  ['pipe, writable', 1, 0, 0],
];

const replaced = (rows, other) =>
  rows.map((row) => {
    const at = row.lastIndexOf(': ');
    return other.has(row.slice(0, at)) ? `${row.slice(0, at)}: ${other.get(row.slice(0, at))}` : row;
  });

function linux(assert) {
  const dir = mkdtempSync(join(tmpdir(), 'r54-linux-'));
  try {
    const program = join(dir, 'r54');
    execFileSync('cc', ['-O2', '-w', '-pthread', fileURLToPath(new URL('r54.c', import.meta.url)), '-o', program]);
    for (const [mode, rows] of [['answers', ANSWERS], ['signals', SIGNALS]]) {
      const out = execFileSync(program, [mode], { cwd: dir, env: { HOME: dir, PATH: process.env.PATH }, encoding: 'utf8' });
      assert.deepEqual(out.trimEnd().split('\n'), [...rows, 'r54 done'], `${mode} on Linux`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export default async function ({ assert, run, variant, host, kernelVersion }) {
  const baseline = process.env.R54_BASELINE === '1';
  const lines = async (mode) => {
    const r = await run(['r54', mode], { cwd: '/tmp' });
    assert.equal(r.status, 0, `${mode}: ${r.stdout}${r.stderr}`);
    const out = r.stdout.trimEnd().split('\n');
    assert.equal(out.pop(), 'r54 done', r.stdout);
    return out;
  };

  const answers = await lines('answers');
  const missed = answers.filter((line) => line.startsWith('  '));
  const rows = answers.filter((line) => !line.startsWith('  '));
  const want = replaced(ANSWERS, WRITING_TO_A_READ_END);
  assert.deepEqual(rows, baseline && rows.includes('write-only /dev/null, asked for POLLIN: 0') ? replaced(want, DEV_NULL) : want);
  if (missed.length) {
    assert.ok(!baseline, missed.join('\n'));
    assert.deepEqual(missed, MISSED);
    assert.equal(answers.indexOf(missed[0]), answers.indexOf('inherited write-only file, asked for POLLIN: POLLIN') + 1);
  }

  assert.deepEqual(await lines('signals'), SIGNALS.map((row) => (baseline && row === PUBLISHED_SIGNAL[0] ? PUBLISHED_SIGNAL[1] : row)));

  const counts = await lines('counts');
  const asked = counts.map((line) => line.replace(/, polled \d+$/, ''));
  const wanted = CALLS.flatMap((call) =>
    COUNTS.map(([what, r, now, published]) => {
      const often = baseline && published === 'often' && Number(/, asked (\d+)$/.exec(asked.find((line) => line.startsWith(`${call}, ${what}: `)))?.[1]);
      if (often !== false) assert.ok(often > 2, `${call}, ${what}: asked ${often}`);
      return `${call}, ${what}: ${r}, asked ${often || (baseline ? published : now)}`;
    }),
  );
  assert.deepEqual(asked, [...wanted, ...CALLS.map((call) => `${call}, signal while it asks: ${baseline ? '0' : '-1 EINTR'}, handler 1`)]);
  if (!baseline) {
    for (const line of counts.filter((l) => /readable: 1|peer gone|writable/.test(l))) assert.match(line, /, polled 1$/);
  }

  const native = process.platform === 'linux' && variant === 'default' && host === 'sync' && !baseline;
  if (native) linux(assert);
  const file = missed.length ? 'an inherited write-only file is missed when another descriptor is ready' : 'none missed';
  console.log(
    `r54${baseline ? ' baseline' : ''} (${variant}, slicc-kernel ${kernelVersion}, ${host} host): ${ANSWERS.length} answers in 30 calls each (${file}), ${SIGNALS.length} with signals, ${asked.length} counts${native ? '; Linux gives the same answers' : ''}`,
  );
}
