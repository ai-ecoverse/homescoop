const FATAL = /RuntimeError|Aborted|unreachable|memory access out of bounds|wasm trap|out of memory/i;

export default async function composite(ctx) {
  const { assert } = ctx;
  const cwd = '/tmp/composite';
  await ctx.write(`${cwd}/.keep`, '');
  const run = (argv) => ctx.run(argv, { cwd });
  const what = async (f, format) => (await run(['magick', 'identify', '-format', format, f])).stdout;
  for (const [f, size, color] of [['logo.png', '2x2', 'red'], ['photo.png', '100x80', 'blue']]) {
    const mk = await run(['magick', '-size', size, `xc:${color}`, f]);
    assert.equal(mk.status, 0, `${f}: ${mk.stderr}`);
  }
  const PLACED = '%m %w %h %[pixel:p{0,0}] %[pixel:p{5,5}] %[pixel:p{6,6}] %[pixel:p{7,7}]';
  const op = await run(['magick', 'photo.png', 'logo.png', '-geometry', '+5+5', '-composite', 'op.png']);
  assert.equal(op.status, 0, `magick photo.png logo.png -geometry +5+5 -composite op.png: rc ${op.status} ${op.stderr}`);
  assert.equal(await what('op.png', PLACED), 'PNG 100 80 srgb(0,0,255) srgb(255,0,0) srgb(255,0,0) srgb(0,0,255)', 'the -composite operator puts the 2x2 logo at +5+5 on the 100x80 photo');
  const cmd = await run(['magick', 'composite', '-geometry', '+5+5', 'logo.png', 'photo.png', 'cmd.png']);
  assert.equal(cmd.status, 0, `magick composite -geometry +5+5 logo.png photo.png cmd.png: rc ${cmd.status} ${cmd.stderr}`);
  assert.doesNotMatch(cmd.stderr, FATAL);
  assert.equal(await what('cmd.png', '%m %w %h %[pixel:p{0,0}] %[pixel:p{1,1}]'), 'PNG 2 2 srgb(255,0,0) srgb(255,0,0)', 'upstream 7.1.2-38 magick composite takes the first image as the base: logo.png photo.png gives the 2x2 logo, the photo placed outside it');
  console.log('composite: magick photo.png logo.png -geometry +5+5 -composite puts the logo on the photo (100x80); magick composite logo.png photo.png follows upstream 7.1.2-38, which takes the first image as the base (2x2)');
}
