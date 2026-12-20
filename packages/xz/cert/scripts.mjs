const plain = (s) =>
  s
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
    .replace(/\x1b[=>]/g, '')
    .replace(/ \x08/g, '')
    .replace(/\r/g, '');

export default async function (ctx) {
  const { run, pty, assert } = ctx;
  const cwd = '/home/xzs';
  await run(['mkdir', '-p', cwd], { cwd: '/home' });
  const sh = (script) => run(['bash', '--norc', '-c', script], { cwd });
  const ok = async (script) => {
    const r = await sh(script);
    assert.equal(r.status, 0, `${script}: rc ${r.status} ${r.stdout}${r.stderr}`);
    return r;
  };
  await ok("printf 'alpha\\nbeta\\n' > a.txt && printf 'alpha\\ngamma\\n' > b.txt && cp a.txt c.txt && xz -k a.txt b.txt c.txt");
  assert.equal((await ok('xzgrep beta a.txt.xz')).stdout, 'beta\n');
  assert.equal((await ok('xzgrep -c a a.txt.xz')).stdout, '2\n');
  assert.equal((await ok('xzgrep -H gamma a.txt.xz b.txt.xz')).stdout, 'b.txt.xz:gamma\n');
  const miss = await sh('xzgrep delta a.txt.xz');
  assert.equal(miss.status, 1, `no match: ${miss.stderr}`);
  assert.equal((await ok('xzdiff a.txt.xz c.txt.xz')).stdout, '');
  const d = await sh('xzdiff a.txt.xz b.txt.xz');
  assert.equal(d.status, 1, `xzdiff of different files: ${d.stderr}`);
  assert.match(d.stdout, /^< beta$/m);
  assert.match(d.stdout, /^> gamma$/m);
  const less = await ok('xzless a.txt.xz');
  assert.equal(less.stdout, 'alpha\nbeta\n', `xzless out=${JSON.stringify(less.stdout)} err=${less.stderr}`);
  assert.doesNotMatch(less.stdout + less.stderr, /may be a binary file/);
  assert.equal((await ok('xzless a.txt.xz b.txt.xz')).stdout, 'alpha\nbeta\nalpha\ngamma\n');
  await ok(': > e.txt && xz -k e.txt');
  assert.equal((await ok('xzless e.txt.xz')).stdout, '', 'an empty .xz shows nothing, not its compressed bytes');
  const page = await pty(['xzless', '-F', '-X', 'b.txt.xz'], { cwd, cols: 40 });
  assert.equal(page.status, 0, `xzless on a pty: status=${page.status} out=${JSON.stringify(page.out)}`);
  assert.equal(plain(page.out).trimEnd(), 'alpha\ngamma', `xzless on a pty: ${JSON.stringify(page.out)}`);
  assert.doesNotMatch(page.out, /may be a binary file/);
  await ok("xz --format=lzma -kf a.txt b.txt && mkdir -p 'dir with space' && cp a.txt.xz 'dir with space/f.xz' && cp b.txt.xz 'dir with space/g h.xz' && printf 'plain text\\n' > plain.txt && seq 500 > long.txt && xz -kf long.txt");
  assert.equal((await ok('xzgrep beta < a.txt.xz')).stdout, 'beta\n', 'xzgrep on stdin');
  assert.equal((await ok('xzgrep -H beta < a.txt.xz')).stdout, '(standard input):beta\n', 'xzgrep -H on stdin');
  assert.equal((await ok('xzgrep -c a - < b.txt.xz')).stdout, '2\n', 'xzgrep -c on stdin named -');
  assert.equal((await ok('xzgrep beta a.txt.lzma')).stdout, 'beta\n', 'xzgrep of a .lzma');
  assert.equal((await ok('xzgrep -H gamma a.txt.lzma b.txt.lzma')).stdout, 'b.txt.lzma:gamma\n', 'xzgrep -H of two .lzma files');
  assert.equal((await ok('xzdiff a.txt.lzma c.txt.xz')).stdout, '', 'xzdiff of a .lzma and an equal .xz');
  const diff = '2c2\n< beta\n---\n> gamma\n';
  const dl = await sh('xzdiff a.txt.lzma b.txt.lzma');
  assert.equal(dl.status, 1, `xzdiff of different .lzma files: ${dl.stderr}`);
  assert.equal(dl.stdout, diff, 'xzdiff of different .lzma files');
  assert.equal((await ok('xzgrep -H beta "dir with space/f.xz"')).stdout, 'dir with space/f.xz:beta\n', 'xzgrep -H of a name with spaces');
  assert.equal((await ok('xzgrep -l gamma "dir with space"/*')).stdout, 'dir with space/g h.xz\n', 'xzgrep -l over names with spaces');
  const ds = await sh('xzdiff "dir with space/f.xz" "dir with space/g h.xz"');
  assert.equal(ds.status, 1, `xzdiff of names with spaces: ${ds.stderr}`);
  assert.equal(ds.stdout, diff, 'xzdiff of names with spaces');
  assert.equal((await ok('xzless "dir with space/g h.xz"')).stdout, 'alpha\ngamma\n', 'xzless of a name with spaces');
  assert.equal((await ok('xzless plain.txt a.txt.lzma')).stdout, 'plain text\nalpha\nbeta\n', 'xzless shows a plain file as it is, and a .lzma decompressed');
  const nope = await sh('xzless nope.xz');
  assert.equal(nope.status, 0, `xzless of a missing file: rc ${nope.status}, as less 668`);
  assert.equal(nope.stdout, 'nope.xz: No such file or directory\n', 'xzless of a missing file: less says so');
  assert.equal(nope.stderr, 'xz: nope.xz: No such file or directory\n', 'xzless of a missing file: the LESSOPEN pipe error is shown');
  const paged = await pty(['xzless', 'long.txt.xz'], {
    cwd,
    cols: 40,
    rows: 10,
    steps: [
      { expect: 'long\\.txt\\.xz', write: ' ' },
      { expect: '18\\r\\n:', write: '/250\r' },
      { expect: '\\x1b\\[7m250\\x1b\\[27m\\r\\n251', write: 'G' },
      { expect: '500\\r\\n\\x1b\\[7m\\(END\\)', write: 'q' },
    ],
  });
  assert.equal(paged.status, 0, `xzless paging: status=${paged.status} failed=${JSON.stringify(paged.failedStep)} out=${JSON.stringify(paged.out)}`);
  const screen = plain(paged.out);
  assert.ok(screen.includes('1\n2\n3\n4\n5\n6\n7\n8\n9\nlong.txt.xz'), `xzless paging: the first page and the prompt: ${JSON.stringify(screen)}`);
  assert.ok(screen.includes('...skipping...\n250\n251\n'), `xzless paging: /250 jumps to line 250: ${JSON.stringify(screen)}`);
  assert.ok(screen.includes('...skipping...\n492\n') && screen.includes('499\n500\n(END)'), `xzless paging: G shows the end: ${JSON.stringify(screen)}`);
  console.log('scripts: xzgrep (match, -c, -H, no match rc 1), xzdiff (same rc 0, different rc 1 with the diff) and xzless (two files, an empty one, -F -X on a pty) run as slicc commands (homescoop#537, homescoop#1487); xzgrep on stdin and .lzma, xzgrep, xzdiff and xzless on names with spaces, xzless of a plain file and a missing one, and paging long.txt.xz on a pty with space, /250, G and q (homescoop#1216)');
}
