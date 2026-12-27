export default async function svgReferences(ctx) {
  const { write, readBytes, assert } = ctx;
  await write('/tmp/svgr/.keep', '');
  const run = (argv) => ctx.run(argv, { cwd: '/tmp/svgr' });
  const made = await run(['magick', '-size', '4x4', 'xc:#123456', 'PNG24:logo.png']);
  assert.equal(made.status, 0, made.stderr);
  const page = (href) => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="4" height="4"><rect width="4" height="4" fill="#ff0000"/><image x="0" y="0" width="4" height="4" xlink:href="${href}"/></svg>`;
  await write('/tmp/svgr/page.svg', page('logo.png'));
  await write('/tmp/svgr/inline.svg', page(`data:image/png;base64,${Buffer.from(await readBytes('/tmp/svgr/logo.png')).toString('base64')}`));
  await write('/tmp/svgr/page.mvg', "viewbox 0 0 4 4\nfill '#ff0000'\nrectangle 0,0 4,4\nimage Over 0,0 4,4 'logo.png'\n");
  const pixel = '%[fx:int(255*p{1,1}.r+0.5)],%[fx:int(255*p{1,1}.g+0.5)],%[fx:int(255*p{1,1}.b+0.5)]';
  const drawn = async (args) => {
    const r = await run(['magick', ...args, '-format', pixel, 'info:']);
    assert.equal(r.status, 0, `magick ${args.join(' ')}: rc ${r.status} ${r.stderr}`);
    return r.stdout;
  };
  for (const file of ['page.svg', 'mvg:page.mvg']) {
    const r = await run(['magick', file, 'out.png']);
    assert.equal(r.status, 1, `${file} names logo.png and is refused without -define svg:external-references=true: rc ${r.status} ${r.stderr}`);
    assert.match(r.stderr, /logo\.png/, `the message names logo.png: ${r.stderr}`);
    assert.equal(await readBytes('/tmp/svgr/out.png'), null, `${file} writes no out.png`);
    assert.equal(await drawn(['-define', 'svg:external-references=true', file]), '18,52,86', `${file} shows logo.png with -define svg:external-references=true`);
  }
  assert.equal(await drawn(['inline.svg']), '18,52,86', 'an image inside the SVG itself (data:) needs no -define');
  assert.equal(await drawn(['-size', '4x4', 'xc:white', '-draw', "image Over 0,0 4,4 'logo.png'"]), '18,52,86', '-draw image needs no -define');
  console.log('svg-references: page.svg and page.mvg load logo.png only with -define svg:external-references=true; a data: image and -draw image need none');
}
