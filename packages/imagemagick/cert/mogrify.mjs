export default async function mogrify(ctx) {
  const { assert } = ctx;
  await ctx.write('/tmp/mogf/.keep', '');
  const runF = (argv) => ctx.run(argv, { cwd: '/tmp/mogf' });
  const sizeF = async (f) => (await runF(['magick', 'identify', '-format', '%m %w %h', f])).stdout;
  for (const f of ['f1.png', 'f2.png', 'f3.png', 'f4.png', 'f5.png', 'full.png']) {
    const mkF = await runF(['magick', '-size', '40x20', 'xc:red', f]);
    assert.equal(mkF.status, 0, mkF.stderr);
  }
  const cut = await runF(['bash', '-c', 'head -c 100 full.png > fbad.png && rm full.png']);
  assert.equal(cut.status, 0, cut.stderr);
  const badBefore = await ctx.readBytes('/tmp/mogf/fbad.png');
  const errorsFor = (stderr) => stderr.split('\n').filter((l) => / @ error\//.test(l));
  const corrupt = await runF(['mogrify', '-resize', '50%', 'f1.png', 'fbad.png', 'f2.png']);
  assert.equal(corrupt.status, 1, `mogrify over f1.png fbad.png f2.png (fbad.png a PNG cut at 100 bytes): rc ${corrupt.status} ${corrupt.stderr}`);
  assert.deepEqual(errorsFor(corrupt.stderr).map((l) => /`(\S+)'/.exec(l)?.[1]), ['fbad.png'], `one error, naming fbad.png (homescoop#1209): ${corrupt.stderr}`);
  assert.ok(Buffer.compare(await ctx.readBytes('/tmp/mogf/fbad.png'), badBefore) === 0, 'the corrupt fbad.png is left as it was');
  assert.deepEqual([await sizeF('f1.png'), await sizeF('f2.png')], ['PNG 20 10', 'PNG 20 10'], `a corrupt file in the middle: f1.png and f2.png both resized (homescoop#1655, #1209): ${corrupt.stderr}`);
  for (const [dir, files] of [['out', ['fbad.png', 'f3.png', 'f4.png']], ['out2', ['nope.png', 'f5.png']]]) {
    await ctx.write(`/tmp/mogf/${dir}/.keep`, '');
    const p = await runF(['mogrify', '-path', dir, '-resize', '50%', ...files]);
    assert.equal(p.status, 1, `mogrify -path ${dir} -resize 50% ${files.join(' ')}: rc ${p.status} ${p.stderr}`);
    assert.match(p.stderr, new RegExp(files[0].replace('.', '\\.')), p.stderr);
    const good = files.slice(1);
    assert.equal((await runF(['ls', '-A', dir])).stdout, ['.keep', ...good].join('\n') + '\n', `mogrify -path ${dir} goes on after ${files[0]} and writes only ${good.join(' and ')} there (homescoop#1655, #1209)`);
    for (const f of good) {
      assert.equal(await sizeF(`${dir}/${f}`), 'PNG 20 10', `${dir}/${f} is resized`);
      assert.equal(await sizeF(f), 'PNG 40 20', `${f} itself is left as it was`);
    }
  }
  const asJpg = await runF(['mogrify', '-format', 'jpg', '-resize', '50%', 'fbad.png', 'f3.png', 'f4.png']);
  assert.equal(asJpg.status, 1, `mogrify -format jpg over fbad.png f3.png f4.png: rc ${asJpg.status} ${asJpg.stderr}`);
  assert.deepEqual([await sizeF('f3.jpg'), await sizeF('f4.jpg')], ['JPEG 20 10', 'JPEG 20 10'], `mogrify -format jpg goes on after the corrupt fbad.png (homescoop#1655, #1209): ${asJpg.stderr}`);
  assert.ok(Buffer.compare(await ctx.readBytes('/tmp/mogf/fbad.png'), badBefore) === 0, 'fbad.png is still as it was');
  assert.equal((await runF(['ls', '-A'])).stdout, '.keep\nf1.png\nf2.png\nf3.jpg\nf3.png\nf4.jpg\nf4.png\nf5.png\nfbad.png\nout\nout2\n', 'no fbad.jpg and no stray files');
  console.log('mogrify: a corrupt file between two good ones is reported once and left, the others resized; -path out and -format jpg go on after a corrupt or missing first file (homescoop#1209)');
  await ctx.write('/tmp/mog/.keep', '');
  const run = (argv) => ctx.run(argv, { cwd: '/tmp/mog' });
  const size = async (f) => (await run(['magick', 'identify', '-format', '%m %w %h', f])).stdout;
  for (const f of ['a.png', 'b.jpg']) {
    const mk = await run(['magick', '-size', '400x300', 'gradient:red-blue', f]);
    assert.equal(mk.status, 0, mk.stderr);
  }
  const r = await run(['mogrify', '-resize', '50%', 'a.png', 'b.jpg']);
  assert.equal(r.status, 0, `mogrify in place: rc ${r.status} ${r.stderr}`);
  assert.equal(r.stderr, '', 'mogrify in place prints nothing');
  assert.equal(await size('a.png'), 'PNG 200 150', 'mogrify without -format/-path rewrites a.png in place (homescoop#353)');
  assert.equal(await size('b.jpg'), 'JPEG 200 150', 'and b.jpg');
  const ls = await run(['magick', 'identify', '-format', '%f\n', '*']);
  assert.deepEqual(ls.stdout.trim().split('\n').sort(), ['a.png', 'b.jpg'], `no stray files: ${ls.stdout}`);
  // homescoop#624: -format over an existing target. mogrify writes to a
  // "<target>-xxxxxxxx~" backup first, a name with no format; until 7.1.2-34
  // upstream encoded the input's format under the new name. Fixed in 7.1.2-35.
  const MAGIC = { WEBP: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP', JPEG: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff };
  const mk = await run(['magick', '-size', '100x50', 'xc:red', 's.png']);
  assert.equal(mk.status, 0, mk.stderr);
  for (const [ext, fmt] of [['webp', 'WEBP'], ['jpg', 'JPEG']]) {
    const pre = await run(['magick', '-size', '10x10', 'xc:green', `s.${ext}`]);
    assert.equal(pre.status, 0, pre.stderr);
    const m = await run(['mogrify', '-format', ext, 's.png']);
    assert.equal(m.status, 0, `mogrify -format ${ext} s.png over an existing s.${ext}: rc ${m.status} ${m.stderr}`);
    assert.equal(await size(`s.${ext}`), `${fmt} 100 50`, `mogrify -format ${ext} over an existing s.${ext} (homescoop#624)`);
    const bytes = await ctx.readBytes(`/tmp/mog/s.${ext}`);
    assert.ok(bytes && MAGIC[fmt](bytes), `s.${ext} starts with ${bytes?.subarray(0, 12).toString('hex')}, not ${fmt} magic bytes (homescoop#624)`);
  }
  const ls2 = await run(['magick', 'identify', '-format', '%f\n', '*']);
  assert.deepEqual(ls2.stdout.trim().split('\n').sort(), ['a.png', 'b.jpg', 's.jpg', 's.png', 's.webp'], `no stray files after -format: ${ls2.stdout}`);
  for (const f of ['o1.png', 'o2.png', 'o3.png']) {
    const mkO = await run(['magick', '-size', '40x20', 'xc:red', f]);
    assert.equal(mkO.status, 0, mkO.stderr);
  }
  const after = await run(['mogrify', '-resize', '50%', 'missing.png', 'o1.png', 'o2.png']);
  assert.equal(after.status, 1, `mogrify over missing.png o1.png o2.png exits 1: rc ${after.status} ${after.stderr}`);
  assert.match(after.stderr, /missing\.png/, `the failure names missing.png (homescoop#1655): ${after.stderr}`);
  assert.deepEqual([await size('o1.png'), await size('o2.png')], ['PNG 20 10', 'PNG 20 10'], `mogrify goes on after a missing first file: o1.png and o2.png resized (homescoop#1655): ${after.stderr}`);
  const mid = await run(['mogrify', '-resize', '50%', 'o1.png', 'missing.png', 'o3.png']);
  assert.equal(mid.status, 1, `mogrify over o1.png missing.png o3.png exits 1: rc ${mid.status} ${mid.stderr}`);
  assert.deepEqual([await size('o1.png'), await size('o3.png')], ['PNG 10 5', 'PNG 20 10'], `a missing file in the middle: o1.png and o3.png both resized (homescoop#1655): ${mid.stderr}`);
  const mkBig = await run(['magick', '-size', '1400x1000', 'gradient:', 'big.png']);
  assert.equal(mkBig.status, 0, mkBig.stderr);
  const bigBefore = await ctx.readBytes('/tmp/mog/big.png');
  const enc = await run(['mogrify', '-limit', 'memory', '24MiB', '-limit', 'map', '0', '-depth', '8', '-rotate', '90', 'big.png', 'o2.png', 'o3.png']);
  assert.equal(enc.status, 1, `mogrify with a failing encode first exits 1: rc ${enc.status} ${enc.stderr}`);
  assert.match(enc.stderr, /cache resources exhausted.*big\.png/, `the failure names big.png (homescoop#1655): ${enc.stderr}`);
  assert.ok(Buffer.compare(await ctx.readBytes('/tmp/mog/big.png'), bigBefore) === 0, 'big.png is unchanged after its failed encode');
  assert.deepEqual([await size('o2.png'), await size('o3.png')], ['PNG 10 20', 'PNG 10 20'], `mogrify goes on after a failed encode: o2.png and o3.png rotated (homescoop#1655): ${enc.stderr}`);
  const ls3 = await run(['magick', 'identify', '-format', '%f\n', '*']);
  assert.deepEqual(ls3.stdout.trim().split('\n').sort(), ['a.png', 'b.jpg', 'big.png', 'o1.png', 'o2.png', 'o3.png', 's.jpg', 's.png', 's.webp'], `no stray files after the failed files: ${ls3.stdout}`);
  await ctx.write('/tmp/mogt/out/.keep', '');
  const runT = (argv) => ctx.run(argv, { cwd: '/tmp/mogt' });
  const sizeT = async (f) => (await runT(['magick', 'identify', '-format', '%m %w %h', f])).stdout;
  for (const f of ['t.png', 'real.png', 'p.png']) {
    const mkT = await runT(['magick', '-size', '40x20', 'xc:red', f]);
    assert.equal(mkT.status, 0, mkT.stderr);
  }
  const prepT = await runT(['bash', '-c', 'ln -s real.png l.png && touch -d @1000000000 t.png real.png && stat -c "%Y" t.png real.png']);
  assert.equal(prepT.stdout, '1000000000\n1000000000\n', `t.png and real.png dated @1000000000: ${prepT.stdout}${prepT.stderr}`);
  const keep = await runT(['mogrify', '-define', 'preserve-timestamp=true', '-resize', '50%', 't.png', 'l.png']);
  assert.equal(keep.status, 0, `mogrify -define preserve-timestamp=true t.png l.png: rc ${keep.status} ${keep.stderr}`);
  assert.deepEqual([await sizeT('t.png'), await sizeT('real.png')], ['PNG 20 10', 'PNG 20 10'], 'mogrify -define preserve-timestamp=true resizes t.png and, through the link l.png, real.png');
  const kept = await runT(['bash', '-c', 'stat -c "%Y %F" t.png real.png; stat -c "%F" l.png; readlink l.png; ls']);
  assert.equal(kept.stdout, '1000000000 regular file\n1000000000 regular file\nsymbolic link\nreal.png\nl.png\nout\np.png\nreal.png\nt.png\n', `in-place mogrify -define preserve-timestamp=true keeps the mtime of t.png (the rename path) and of real.png through the symlink l.png (the copy path), l.png stays a link, no stray files (upstream 7.1.2-37; 7.1.2-36-3 dated both now): ${kept.stdout}${kept.stderr}`);
  const viaPath = await runT(['mogrify', '-path', 'out', '-resize', '50%', '--', 'p.png']);
  assert.equal(viaPath.status, 0, `mogrify -path out -- p.png: rc ${viaPath.status} ${viaPath.stderr}`);
  assert.deepEqual([await sizeT('out/p.png'), await sizeT('p.png')], ['PNG 20 10', 'PNG 40 20'], `mogrify -path out -resize 50% -- p.png writes out/p.png and leaves p.png (upstream 7.1.2-37): ${viaPath.stderr}`);
  const outLs = await runT(['ls', '-A', 'out']);
  assert.equal(outLs.stdout, '.keep\np.png\n', `out holds p.png and nothing else (7.1.2-36-3 wrote out/--): ${outLs.stdout}${outLs.stderr}`);
  console.log('mogrify: in place without -format/-path (a.png, b.jpg 400x300 -> 200x150); -format webp/jpg over existing targets writes WEBP/JPEG bytes (homescoop#624); after a missing or failed file mogrify goes on with the rest and exits 1 naming it (homescoop#1655); -define preserve-timestamp=true keeps the mtime on the rename and the symlink copy path, and -path out -- p.png writes out/p.png (upstream 7.1.2-37)');
}
