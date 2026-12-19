const ROW = [
  ['open lnk/f', '0 abc'],
  ['stat lnk/f', '0'],
  ['chdir lnk', '0'],
  ['getcwd in lnk', '/tmp/r41b/real'],
  ['open ../x from lnk', '0 top'],
  ['open f from lnk', '0 abc'],
  ['chdir .. from lnk', '0'],
  ['getcwd back', '/tmp/r41b'],
  ['open a 1206-byte in/.. path', '0 abc'],
  ['stat a 1206-byte in/.. path', '0'],
  ['rename real/f real/g', '0'],
  ['open real/g', '0 abc'],
  ['rename real/g real/f', '0'],
  ['link t/f t/hl', '0'],
  ['nlink t/hl', '2'],
  ['open t/hl', '0 tmp'],
  ['unlink t/hl', '0'],
  ['nlink t/f', '1'],
  ['chdir t', '0'],
  ['link f hl2 in t', '0'],
  ['nlink hl2 in t', '2'],
  ['unlink hl2 in t', '0'],
  ['chdir .. from t', '0'],
  ['symlink real/f sl', '0'],
  ['readlink sl', 'real/f'],
  ['open sl', '0 abc'],
  ['unlink sl', '0'],
  ['symlink ../x real/up', '0'],
  ['readlink real/up', '../x'],
  ['open real/up', '0 top'],
  ['unlink real/up', '0'],
  ['stat sl after unlink', 'ENOENT'],
];

const rows = (tag) => ROW.map(([what, want]) => `${tag}: ${what}: ${want}`);

export default async function (ctx) {
  const { run, assert, kernel } = ctx;
  await run(['mkdir', '-p', '/tmp/r41b/t']);
  await kernel.mount({ type: 'tmpfs', source: 'none', target: '/tmp/r41b/t' });
  const r = await run(['r41b'], { cwd: '/tmp' });
  await kernel.umount('/tmp/r41b/t');
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.deepEqual(r.stdout.trim().split('\n'), [
    'setup: symlink real lnk: 0',
    'setup: chdir /tmp/r41b: 0',
    ...rows('fd 3 cwd'),
    'dup2 file 3: 3',
    ...rows('dup2'),
    'close 3: 0',
    ...rows('closed'),
    'r41b done',
  ], r.stdout);
  console.log(`r41b (${ctx.variant}, slicc-kernel ${ctx.kernelVersion}): with fd 3 intact, after dup2(file, 3) and after close(3): relative paths through a symlinked directory (lnk/f; chdir lnk lands in the physical real, where ../x and f resolve), a 1206-byte relative path of in/.., relative rename, link (on a tmpfs mount, from the cwd and inside it), unlink, and symlink with its relative target kept as written (readlink real/f, and ../x resolved from the link's directory)`);
}
