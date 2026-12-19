export const build = { asyncify: true };

const FORK = (what) => `${what}: total=300000 (want 300000) bad=0 ended_on_hup_alone=1 eof_read=0 timeout=0 child=0 polls_ok=1`;

const WANT = [
  'pipe 5 bytes, writer gone: 1 revents=POLLIN|POLLHUP',
  'pipe read 2: 2 "he"',
  'pipe 3 bytes left: 1 revents=POLLIN|POLLHUP',
  'pipe read rest: 3 "llo"',
  'pipe drained to EOF: 1 revents=POLLHUP',
  'pipe read at EOF: 0 ""',
  'pipe after the EOF read: 1 revents=POLLHUP',
  'mkfifo f1: 0',
  'fifo f1 open: reader=1 writer=1',
  'fifo empty, writer open: 0 revents=0',
  'fifo empty, writer gone: 1 revents=POLLHUP',
  'fifo read at EOF: 0 ""',
  'mkfifo f2: 0',
  'fifo f2 open: reader=1 writer=1',
  'fifo 3 bytes, writer open: 1 revents=POLLIN',
  'fifo 3 bytes, writer gone: 1 revents=POLLIN|POLLHUP',
  'fifo read: 3 "abc"',
  'fifo drained to EOF: 1 revents=POLLHUP',
  'fifo read at EOF: 0 ""',
  FORK('fork pipe'),
  'mkfifo f3: 0',
  'fork fifo writer open: 1',
  FORK('fork fifo'),
  'r47poll done',
];

export default async function ({ assert, run, variant, kernelVersion }) {
  const [maj, min] = String(kernelVersion).split('.').map(Number);
  assert.ok(maj > 1 || min >= 125, `slicc-kernel ${kernelVersion}: POLLHUP alone on a drained pipe needs 1.125.0 or later`);
  const r = await run(['r47poll'], { cwd: '/tmp' });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.deepEqual(r.stdout.trimEnd().split('\n'), WANT, r.stdout);
  const empty = await run(['bash', '-c', 'true | r47poll stdin'], { cwd: '/tmp' });
  assert.equal(empty.status, 0, `${empty.stdout}${empty.stderr}`);
  assert.deepEqual(empty.stdout.trimEnd().split('\n'), ['stdin hup: revents=POLLHUP', 'stdin data: ""', 'stdin after eof: 1 revents=POLLHUP'], empty.stdout);
  const data = await run(['bash', '-c', 'printf hi | r47poll stdin'], { cwd: '/tmp' });
  assert.equal(data.status, 0, `${data.stdout}${data.stderr}`);
  assert.deepEqual(data.stdout.trimEnd().split('\n'), ['stdin hup: revents=POLLIN|POLLHUP', 'stdin data: "hi"', 'stdin after eof: 1 revents=POLLHUP'], data.stdout);
  console.log(`r47poll (${variant}, slicc-kernel ${kernelVersion}): a pipe and a FIFO with bytes left after the writer closed give POLLIN|POLLHUP, and POLLHUP alone once drained to EOF; a forked child writing 300000 bytes through a pipe and through a FIFO loses none under Linux's loop (read on POLLIN, stop on POLLHUP alone); a shell pipeline's stdin gives POLLHUP for true | and POLLIN|POLLHUP for printf hi |, then POLLHUP after EOF`);
}
