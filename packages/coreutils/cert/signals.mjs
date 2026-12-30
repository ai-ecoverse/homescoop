const INHERITS = [1, 222, 6];
const PIECES = 'seq 2 | split -l 1';
const ROWS = [
  { cmd: 'timeout 5 cat /proc/self/status', want: [], what: 'timeout ignores TTIN and TTOU itself, its command does not' },
  { cmd: 'timeout --foreground 5 cat /proc/self/status', want: [], what: 'the same with --foreground' },
  { cmd: 'timeout 5 /bin/sh -c "cat /proc/self/status"', want: [], what: 'the same for a command with a path' },
  { cmd: "trap '' HUP; timeout 5 cat /proc/self/status", want: ['HUP'], what: 'a signal the caller ignores stays ignored' },
  { cmd: "trap '' HUP TTIN TTOU; timeout 5 cat /proc/self/status", want: ['HUP'], what: 'but TTIN and TTOU never do' },
  { cmd: "trap '' TERM; timeout -s INT 5 cat /proc/self/status", want: ['TERM'], what: 'TERM too, when timeout sends another signal' },
  { cmd: "trap '' TERM; timeout 5 cat /proc/self/status", want: [], what: 'the signal timeout sends is never ignored' },
  { cmd: `${PIECES} --filter='cat /proc/self/status'`, want: [], pieces: 2, what: 'split ignores PIPE itself, CMD does not' },
  { cmd: `${PIECES} --filter='cat /proc/$PPID/status'`, want: ['PIPE'], pieces: 2, what: 'and split goes on ignoring it' },
  { cmd: `trap '' PIPE; ${PIECES} --filter='cat /proc/self/status'`, want: ['PIPE'], pieces: 2, what: 'a PIPE the caller ignores stays ignored' },
];
const NAMES = { 1: 'HUP', 2: 'INT', 13: 'PIPE', 15: 'TERM', 21: 'TTIN', 22: 'TTOU' };

export function ignored(status) {
  return [...status.matchAll(/^SigIgn:\s*([0-9a-f]+)$/gm)].map(([, hex]) => {
    const bits = BigInt(`0x${hex}`);
    return Array.from({ length: 64 }, (_, i) => i + 1).filter((sig) => bits & (1n << BigInt(sig - 1))).map((sig) => NAMES[sig] ?? String(sig));
  });
}

export default async function (ctx) {
  const { run, assert } = ctx;
  const version = String(ctx.kernel?.version ?? '');
  assert.match(version, /^\d+\.\d+\.\d+/, `the kernel's version: ${version}`);
  const now = version.split(/[.-]/).slice(0, 3).map(Number);
  const at = now.findIndex((n, i) => n !== INHERITS[i]);
  const rows = at < 0 || now[at] > INHERITS[at] ? ROWS : ROWS.filter((r) => !r.cmd.startsWith('trap'));
  for (const { cmd, want, pieces = 1, what } of rows) {
    const r = await run(['bash', '-c', cmd], { cwd: '/tmp' });
    const got = ignored(r.stdout);
    assert.equal(r.status, 0, `${cmd}: rc=${r.status} ${r.stderr}`);
    assert.deepEqual(got, Array(pieces).fill(want), `${what}: ${cmd}: ignored: ${got.map((g) => g.join(' ') || 'none').join('; ')}`);
  }
  console.log(`signals: a command under timeout or split --filter starts with the signals ignored that its caller ignores: ${rows.length} of ${ROWS.length} rows on slicc-kernel ${version}`);
}
