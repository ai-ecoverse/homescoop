const FACES = { Helvetica: 'n019003l', 'Helvetica-Bold': 'n019004l', 'Helvetica-Oblique': 'n019023l', 'Helvetica-BoldOblique': 'n019024l' };
const TEXT = 'Hamburgefonts';

export default async function fonts(ctx) {
  const { assert } = ctx;
  const cwd = '/tmp/fonts';
  await ctx.write(`${cwd}/.keep`, '');
  const run = (argv) => ctx.run(argv, { cwd });
  const clean = async (argv) => {
    const r = await run(argv);
    assert.equal(r.status, 0, `${argv.join(' ')}: rc ${r.status} ${r.stderr}`);
    assert.equal(r.stderr, '', `${argv.join(' ')} warns: ${r.stderr}`);
    return r.stdout;
  };
  const draw = (font, text, out) => ['magick', '-size', '400x60', 'xc:white', ...(font ? ['-font', font] : []), '-pointsize', '40', '-fill', 'black', '-annotate', '+10+45', text, out];
  const ink = async (f) => Number((await clean(['magick', f, '-colorspace', 'gray', '-threshold', '50%', '-format', '%[fx:int((1-mean)*w*h)]', 'info:'])).trim());
  const bbox = async (f) => (await clean(['magick', f, '-format', '%@', 'info:'])).trim();
  const ae = async (a, b) => {
    const r = await run(['magick', 'compare', '-metric', 'AE', a, b, 'null:']);
    assert.ok(r.status === 0 || r.status === 1, `compare ${a} ${b}: rc ${r.status} ${r.stderr}`);
    return Number(r.stderr.trim().split(/\s/)[0]);
  };

  const list = await clean(['magick', '-list', 'font']);
  const faces = Object.fromEntries([...list.matchAll(/^  Font: (\S+)\n(?:    .*\n)*?    glyphs: (\S+)$/gm)].map((m) => [m[1], m[2]]));
  assert.deepEqual(Object.keys(faces).sort(), Object.keys(FACES).sort(), `magick -list font names the four faces of type.xml: ${list.slice(0, 400)}`);
  for (const [name, file] of Object.entries(FACES)) {
    assert.match(faces[name], new RegExp(`/etc/ImageMagick-7/\\.\\./fonts/${file}\\.pfb$`), `${name} is etc/fonts/${file}.pfb`);
  }

  const width = {};
  for (const name of Object.keys(FACES)) {
    await clean(draw(name, TEXT, `${name}.png`));
    const box = await bbox(`${name}.png`);
    width[name] = Number(box.split('x')[0]);
    assert.ok((await ink(`${name}.png`)) > 500, `-font ${name} draws ${TEXT} (${box})`);
    await clean(['magick', '-font', name, '-pointsize', '40', `label:${TEXT}`, `label-${name}.png`]);
  }
  assert.ok(width['Helvetica-Bold'] > width.Helvetica, `Helvetica-Bold is wider than Helvetica: ${JSON.stringify(width)}`);
  assert.ok(width['Helvetica-BoldOblique'] > width['Helvetica-Oblique'], `Helvetica-BoldOblique is wider than Helvetica-Oblique: ${JSON.stringify(width)}`);
  const names = Object.keys(FACES);
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      assert.ok((await ae(`${names[i]}.png`, `${names[j]}.png`)) > 0, `-font ${names[i]} and -font ${names[j]} draw different glyphs`);
    }
  }
  await clean(draw(null, TEXT, 'default.png'));
  assert.equal(await ae('default.png', 'Helvetica.png'), 0, 'text without -font is Helvetica');

  await clean(['magick', '-pointsize', '40', 'label:Привет é', 'ru.png']);
  const [rw, rh] = (await clean(['magick', 'identify', '-format', '%w %h', 'ru.png'])).split(' ').map(Number);
  assert.ok(rw > 100 && rh >= 40, `label:"Привет é" is ${rw}x${rh}`);
  for (const c of ['П', 'р', 'и', 'в', 'е', 'т', 'é']) {
    await clean(draw(null, c, `c-${c.codePointAt(0)}.png`));
    assert.ok((await ink(`c-${c.codePointAt(0)}.png`)) > 20, `the default font has a glyph for ${c} (U+${c.codePointAt(0).toString(16).toUpperCase()})`);
  }
  await clean(draw(null, 'e', 'c-e.png'));
  assert.ok((await ae('c-e.png', `c-${'é'.codePointAt(0)}.png`)) > 0, 'é is drawn with its accent, not as e');
  const cjk = await run(draw(null, '中', 'c-cjk.png'));
  assert.equal(cjk.status, 0, cjk.stderr);
  assert.equal(await ink('c-cjk.png'), 0, 'a character the font lacks draws nothing (so the glyph checks above mean something)');

  const arial = await run(draw('Arial', TEXT, 'arial.png'));
  assert.equal(arial.status, 0, `-font Arial: rc ${arial.status} ${arial.stderr}`);
  assert.match(arial.stderr, /unable to read font `Arial' @ warning\/annotate\.c\/RenderType/, `-font Arial warns: ${arial.stderr}`);
  assert.equal(await ae('arial.png', 'Helvetica.png'), 0, '-font Arial, which the package lacks, falls back to the default face');
  const label = await run(['magick', '-font', 'Arial', '-pointsize', '40', `label:${TEXT}`, 'label-arial.png']);
  assert.equal(label.status, 0, label.stderr);
  assert.match(label.stderr, /unable to read font `Arial'/, label.stderr);
  assert.equal(await ae('label-arial.png', 'label-Helvetica.png'), 0, 'label: with -font Arial is the default face too');
  console.log(`fonts: magick -list font has the four type.xml faces, each drawing its own glyphs (widths ${JSON.stringify(width)}); Cyrillic and é draw; -font Arial warns (RenderType) and falls back to Helvetica, rc 0`);
}
