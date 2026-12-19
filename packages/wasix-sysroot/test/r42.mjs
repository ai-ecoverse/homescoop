export const kernelOptions = { hostname: 'r42-node', users: 'enforce' };

const LONG = 'abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyzabcdefghijkl';

export default async function (ctx) {
  const { run, assert } = ctx;
  const requireServed = process.env.R42_KERNEL === '1';
  const r = await run(['r42'], { cwd: '/tmp' });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  const lines = r.stdout.trim().split('\n');
  const served = lines[0] === 'start: HOSTNAME set, /etc/hostname present';
  if (requireServed) assert.ok(served, `R42_KERNEL=1: the kernel serves no /etc/hostname to WASIX\n${r.stdout}`);
  else assert.ok(served || lines[0] === 'start: HOSTNAME set, /etc/hostname absent', r.stdout);
  const gone = served ? 'r42-node' : null;
  const want = [
    lines[0],
    `kernel file, no HOSTNAME: 0 ${served ? 'r42-node' : 'slicc'} uname=same`,
    'file: 0 r42-file uname=same',
    'file without newline: 0 r42-nonl uname=same',
    `file 64 chars: 0 ${LONG} uname=same`,
    'empty file: 0 r42-env uname=same',
    'blank line: 0 r42-second uname=same',
    'comment line: 0 r42-after uname=same',
    'comment only: 0 r42-env uname=same',
    'comment, no newline: 0 r42-env uname=same',
    'indented comment and blank lines: 0 r42-third uname=same',
    'comment then a bad line: 0 r42-env uname=same',
    '700-byte file, comment first: 0 r42-long uname=same',
    '1024-byte file, last line without newline: 0 r42-full uname=same',
    '1090-byte comment, then a name: 0 r42-env uname=same',
    'file 65 chars: 0 r42-env uname=same',
    'file 399 chars, no newline: 0 r42-env uname=same',
    'file with a slash: 0 r42-env uname=same',
    'file with a space inside: 0 r42-env uname=same',
    ...(served ? ['mkfifo /etc/hostname: -1'] : [
      'mkfifo /etc/hostname: 0',
      'fifo, no writer: 0 r42-env',
      'fifo writer: 1',
      'fifo, a prefix then EAGAIN: 0 r42-env',
      'fifo, a comment then EAGAIN: 0 r42-env',
      'fifo, a whole line: 0 r42-pipe',
      'fifo, a comment then a line: 0 r42-pipe2',
    ]),
    `unlink /etc/hostname: ${served ? -1 : 0}`,
    `after unlink: /etc/hostname ${served ? 'present' : 'absent'}`,
    `no file: 0 ${gone ?? 'r42-env'} uname=same`,
    `no file, empty HOSTNAME: 0 ${gone ?? 'slicc'} uname=same`,
    `no file, no HOSTNAME: 0 ${gone ?? 'slicc'} uname=same`,
    'empty file, no HOSTNAME: 0 slicc uname=same',
    'gethostname 4 bytes: 0 r42',
    'r42 done',
  ];
  assert.deepEqual(lines, want, r.stdout);
  const s = await run(['r42', 'shapes'], { cwd: '/tmp' });
  assert.equal(s.status, 0, `${s.stdout}${s.stderr}`);
  assert.deepEqual(s.stdout.trim().split('\n'), [
    'shapes: /etc/hostname removable',
    `shapes: mkdir /etc/hostname: ${served ? 'File exists' : '0'}`,
    `directory: 0 ${served ? 'r42-node' : 'r42-env'} uname=same`,
    'shapes: symlink to a file: 0',
    'symlink to a file: 0 r42-link uname=same',
    'shapes: symlink to /dev/zero: 0',
    'symlink to /dev/zero: 0 r42-env uname=same',
    'NUL inside the line: 0 r42-env uname=same',
    'shapes: chmod 0600: 0',
    'shapes: mode 600',
    'root-only file, as root: 0 r42-secret uname=same',
  ], s.stdout);
  assert.equal(ctx.kernel.users.mode, 'enforce');
  await ctx.kernel.users.add({ name: 'cone' });
  const c = await run(['r42', 'cone'], { cwd: '/tmp', user: 'cone' });
  assert.equal(c.status, 0, `${c.stdout}${c.stderr}`);
  assert.deepEqual(c.stdout.trim().split('\n'), [
    'cone: read /etc/hostname: Permission denied',
    'root-only file, as cone: 0 r42-env uname=same',
    'cone: write /etc/hostname: Permission denied',
  ], c.stdout);
  const l = await run(['r42', 'loop'], { cwd: '/tmp' });
  assert.equal(l.status, 0, `${l.stdout}${l.stderr}`);
  const [count, took] = l.stdout.trim().split('\n');
  assert.equal(count, 'loop: 2000 calls, 2000 the same (r42-node)', l.stdout);
  const ms = Number(/^loop ms: (\d+)$/.exec(took)?.[1]);
  assert.ok(ms < 10000, `2000 gethostname() calls take ${took}; the budget is 10 s (5 ms a call)`);
  const rows = served
    ? 'the kernel serves /etc/hostname (r42-node) with HOSTNAME unset; a root-written file wins'
    : 'no kernel /etc/hostname for WASIX; a FIFO there with no writer or with a prefix and then EAGAIN gives HOSTNAME, a whole line in it is used; file missing gives HOSTNAME, both missing slicc';
  console.log(`r42 (${ctx.variant}, slicc-kernel ${ctx.kernelVersion}): gethostname()/uname().nodename take /etc/hostname's first line that isn't blank or a '#' comment, trimmed (with or without a newline, 64 chars kept, comments within the first 1024 bytes skipped, a last line ending at byte 1024 without a newline kept, a comment running past byte 1024 falls back); a comment-only file, an empty, 65-char, 399-char, slash or inner-space line falls back to HOSTNAME, then slicc; errno untouched; ${rows}; a directory at /etc/hostname${served ? ' (EEXIST here: the kernel serves the name)' : ''} and a symlink to /dev/zero fall back to HOSTNAME, a symlink to a file is followed, a NUL inside the line falls back; a root-written 0600 file is read by root, while cone (users enforce) can neither read nor write it and gets HOSTNAME; 2000 calls take ${ms} ms`);
}
