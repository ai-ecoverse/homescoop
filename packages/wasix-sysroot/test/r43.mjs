const ROW = [
  ['open real/f', '0 abc'],
  ['open ./real/f', '0 abc'],
  ['openat AT_FDCWD real/f', '0 abc'],
  ['stat real/f', '0'],
  ['fstatat AT_FDCWD real/f', '0'],
  ['access real/f', '0'],
  ['open /tmp/r43/real/f', '0 abc'],
  ['create real/g', null],
  ['realpath real/f', '/tmp/r43/real/f'],
  ['chdir real', '0'],
  ['getcwd', '/tmp/r43/real'],
  ['open f', '0 abc'],
  ['chdir ..', '0'],
  ['getcwd', '/tmp/r43'],
  ['open real/f again', '0 abc'],
  ['chdir missing', 'ENOENT'],
  ['chdir real/f', 'ENOTDIR'],
  ['chdir /tmp/r43/missing', 'ENOENT'],
  ['getcwd after failed chdir', '/tmp/r43'],
  ['open real/f after failed chdir', '0 abc'],
  ['getcwd(NULL, 0)', '/tmp/r43 8'],
  ['getcwd(NULL, 9)', '/tmp/r43 8'],
  ['getcwd(NULL, 8)', 'ERANGE'],
  ['getcwd 9 bytes', '/tmp/r43'],
  ['getcwd 8 bytes', 'ERANGE'],
  ['getcwd 0 bytes', 'EINVAL'],
];

const CLOSEFROM = [
  'closefrom 3..255: close(3) 0',
  'closefrom: rename cf-a cf-b: 0',
  'closefrom: open cf-b: 0 cf',
  'closefrom: stat cf-a: ENOENT',
  'closefrom: unlink cf-b: 0',
  'closefrom: stat cf-b: ENOENT',
  'closefrom: mkdir cf-d: 0',
  'closefrom: opendir .: cf-d other real',
  'closefrom: rmdir cf-d: 0',
  'closefrom: mkdir a 458-byte relative path: 9 of 9 levels',
  'closefrom: rename long/f long/g: 0',
  'closefrom: open long/g: 0 long',
  'closefrom: opendir long: g',
  'closefrom: stat a 469-byte absolute path: 0',
  'closefrom: chdir long: 0',
  'closefrom: getcwd in long: 467 = /tmp/r43/long',
  'closefrom: open g in long: 0 long',
  'closefrom: opendir . in long: g',
  'closefrom: rename g h in long: 0',
  'closefrom: unlink h in long: 0',
  'closefrom: mkdir sub in long: 0',
  'closefrom: opendir . in long again: sub',
  'closefrom: rmdir sub in long: 0',
  'closefrom: chdir /tmp/r43: 0',
  'closefrom: getcwd: /tmp/r43',
  'closefrom: rmdir the long path: 9 of 9 levels',
  'closefrom: open real/f: 0 abc',
  'r43 closefrom done',
];

const rows = (tag) => ROW.map(([what, want]) => `${tag}: ${what}: ${want ?? `0 ${tag}`}`);

export default async function (ctx) {
  const { run, assert } = ctx;
  const r = await run(['r43'], { cwd: '/tmp' });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.deepEqual(r.stdout.trim().split('\n'), [
    'chdir /tmp/r43: 0',
    ...rows('fd 3 cwd'),
    'dup2 file 3: 0',
    ...rows('dup2'),
    'dup2: fd 3 reads: xyz',
    'close 3: 0',
    ...rows('closed'),
    'reopen: fd 3',
    ...rows('reused'),
    'r43 done',
  ], r.stdout);
  const f = await run(['r43', 'fresh'], { cwd: '/tmp/r43' });
  assert.equal(f.status, 0, `${f.stdout}${f.stderr}`);
  assert.deepEqual(f.stdout.trim().split('\n'), [
    'fresh: dup2 file 3: 0',
    ...rows('fresh'),
    'r43 fresh done',
  ], f.stdout);
  const c = await run(['r43', 'closefrom'], { cwd: '/tmp/r43' });
  assert.equal(c.status, 0, `${c.stdout}${c.stderr}`);
  assert.deepEqual(c.stdout.trim().split('\n'), CLOSEFROM, c.stdout);
  console.log(`r43 (${ctx.variant}, slicc-kernel ${ctx.kernelVersion}): after dup2(file, 3), close(3) and a new file landing on fd 3, relative open/openat/stat/fstatat/access/create, realpath, chdir real and back with '..', failed chdirs (ENOENT, ENOTDIR) that keep the cwd, and getcwd (NULL with size 0, 9 and 8; 9-, 8- and 0-byte buffers: ERANGE when the NUL doesn't fit, EINVAL for 0) resolve against the cwd (/tmp/r43) through the libc cwd string instead of fd 3; also with fd 3 replaced before the first chdir in a program started in /tmp/r43; after a closefrom-style close of fd 3..255, relative rename, unlink, mkdir and opendir('.') work, and so do mkdir, rename, open, opendir, stat and chdir through a 458-byte relative path (getcwd 467 bytes) and a 469-byte absolute one`);
}
