function icc(desc, gamma, primaries) {
  const u32 = (v) => {
    const b = Buffer.alloc(4);
    b.writeUInt32BE(v);
    return b;
  };
  const s15 = (v) => {
    const b = Buffer.alloc(4);
    b.writeInt32BE(Math.round(v * 65536));
    return b;
  };
  const D50 = [0.9642, 1, 0.8249];
  const xyz = (c) => Buffer.concat([Buffer.from('XYZ '), Buffer.alloc(4), ...c.map(s15)]);
  const curv = () => {
    const b = Buffer.alloc(14);
    b.write('curv');
    b.writeUInt32BE(1, 8);
    b.writeUInt16BE(Math.round(gamma * 256), 12);
    return b;
  };
  const tags = [
    ['desc', Buffer.concat([Buffer.from('desc'), Buffer.alloc(4), u32(desc.length + 1), Buffer.from(`${desc}\0`), Buffer.alloc(78)])],
    ['cprt', Buffer.concat([Buffer.from('text'), Buffer.alloc(4), Buffer.from('none\0')])],
    ['wtpt', xyz(D50)],
    ...['r', 'g', 'b'].map((c, i) => [`${c}XYZ`, xyz(primaries[i])]),
    ...['r', 'g', 'b'].map((c) => [`${c}TRC`, curv()]),
  ];
  let offset = 128 + 4 + 12 * tags.length;
  const table = [u32(tags.length)];
  const data = [];
  for (const [sig, body] of tags) {
    const padded = Buffer.concat([body, Buffer.alloc((4 - (body.length % 4)) % 4)]);
    table.push(Buffer.from(sig), u32(offset), u32(body.length));
    data.push(padded);
    offset += padded.length;
  }
  const head = Buffer.alloc(128);
  head.writeUInt32BE(offset, 0);
  head.writeUInt32BE(0x02100000, 8);
  head.write('mntr', 12);
  head.write('RGB ', 16);
  head.write('XYZ ', 20);
  head.write('acsp', 36);
  D50.forEach((v, i) => head.writeInt32BE(Math.round(v * 65536), 68 + 4 * i));
  return Buffer.concat([head, ...table, ...data]);
}

const SRGB = [[0.4361, 0.2225, 0.0139], [0.3851, 0.7169, 0.0971], [0.1431, 0.0606, 0.7141]];
const WIDE = [[0.6097, 0.3111, 0.0195], [0.2053, 0.6257, 0.0609], [0.1492, 0.0632, 0.7446]];

export default async function delegates(ctx) {
  const { assert } = ctx;
  const cwd = '/tmp/delegates';
  await ctx.write(`${cwd}/.keep`, '');
  await ctx.write(`${cwd}/a.icc`, icc('homescoop-srgb', 2.2, SRGB));
  await ctx.write(`${cwd}/b.icc`, icc('homescoop-wide', 563 / 256, WIDE));
  const run = (argv) => ctx.run(argv, { cwd });
  const ok = async (argv) => {
    const r = await run(argv);
    assert.equal(r.status, 0, `${argv.join(' ')}: rc ${r.status} ${r.stderr}`);
    assert.equal(r.stderr, '', `${argv.join(' ')}: ${r.stderr}`);
    return r.stdout;
  };
  const fmt = async (f, spec) => (await ok(['magick', 'identify', '-format', spec, f])).trim();
  const metric = async (m, a, b, extra = []) => {
    const r = await run(['magick', 'compare', '-metric', m, ...extra, a, b, 'null:']);
    assert.ok(r.status === 0 || r.status === 1, `compare -metric ${m} ${a} ${b}: rc ${r.status} ${r.stderr}`);
    const [abs, norm] = /^(\S+) \((\S+)\)/.exec(r.stderr.trim()).slice(1).map(Number);
    return { abs, norm };
  };

  await ok(['magick', '-seed', '7', '-size', '64x48', 'plasma:', '-depth', '8', 'src.png']);
  assert.equal(await fmt('src.png', '%m %w %h %z'), 'PNG 64 48 8', 'an 8-bit plasma source');
  const lossless = [
    ['libwebp lossless', ['-define', 'webp:lossless=true'], 'l.webp', '%m', 'WEBP'],
    ['libtiff LZW', ['-compress', 'LZW'], 'lzw.tif', '%m %C', 'TIFF LZW'],
    ['libtiff Deflate (zlib)', ['-compress', 'Zip'], 'zip.tif', '%m %C', 'TIFF Zip'],
    ['openjpeg (reversible)', [], 'l.jp2', '%m %w %h', 'JP2 64 48'],
    ['libtiff CIELab 16-bit', ['-colorspace', 'Lab', '-depth', '16'], 'lab.tif', '%m %[colorspace] %z', 'TIFF CIELab 16'],
  ];
  const seen = [];
  for (const [what, opts, out, spec, want] of lossless) {
    await ok(['magick', 'src.png', ...opts, out]);
    assert.equal(await fmt(out, spec), want, `${what}: ${out} is ${want}`);
    const back = `${out}.png`;
    await ok(['magick', out, '-colorspace', 'sRGB', '-depth', '8', back]);
    assert.equal((await metric('AE', 'src.png', back)).abs, 0, `${what}: src.png -> ${out} -> PNG is lossless (AE 0)`);
    seen.push(what);
  }
  assert.ok((await metric('AE', 'src.png', 'l.jp2')).abs === 0, 'compare reads l.jp2 directly: AE 0');
  await ok(['magick', 'l.webp', '-compress', 'LZW', 'chain-lzw.tif']);
  await ok(['magick', 'chain-lzw.tif', '-compress', 'Zip', 'chain-zip.tif']);
  await ok(['magick', 'chain-zip.tif', 'chain.jp2']);
  await ok(['magick', 'chain.jp2', 'chain.png']);
  assert.equal((await metric('AE', 'src.png', 'chain.png')).abs, 0, 'PNG -> WebP lossless -> TIFF LZW -> TIFF Deflate -> JP2 -> PNG is lossless (AE 0)');
  seen.push('the chain PNG, WebP, TIFF LZW, TIFF Deflate, JP2, PNG');
  await ok(['magick', 'src.png', '-quality', '50', 'lossy.jp2']);
  assert.ok((await metric('AE', 'src.png', 'lossy.jp2')).abs > 0, 'a lossy JP2 (-quality 50) differs, so AE 0 above means something');
  await ok(['magick', 'src.png', '-quality', '100', '-sampling-factor', '1x1', 'q.jpg']);
  const psnr = await metric('PSNR', 'src.png', 'q.jpg');
  assert.ok(psnr.abs > 40, `libjpeg-turbo at -quality 100, 4:4:4: PSNR ${psnr.abs} dB`);

  await ok(['magick', 'src.png', '-profile', 'a.icc', 'a.png']);
  assert.equal(await fmt('a.png', '%[icc:description]'), 'homescoop-srgb', 'a first -profile assigns the profile');
  assert.equal((await metric('AE', 'src.png', 'a.png')).abs, 0, 'and leaves the pixels');
  await ok(['magick', 'a.png', '-profile', 'b.icc', 'b.png']);
  assert.equal(await fmt('b.png', '%[icc:description]'), 'homescoop-wide', 'a second -profile converts through lcms2');
  const moved = await metric('AE', 'src.png', 'b.png');
  assert.ok(moved.abs > 0, `lcms2 changed the pixels into the wide-gamut profile (AE ${moved.abs})`);
  await ok(['magick', 'b.png', '-profile', 'a.icc', 'back.png']);
  assert.equal(await fmt('back.png', '%[icc:description]'), 'homescoop-srgb');
  const back = await metric('MAE', 'src.png', 'back.png');
  assert.ok(back.norm < 0.001, `lcms2 round trip back to the first profile: mean absolute error ${back.norm} (${back.abs}), under a quarter of a level`);
  const peak = await metric('PAE', 'src.png', 'back.png');
  assert.ok(peak.abs <= 4096, `lcms2 round trip back to the first profile: no pixel more than 16 levels off (PAE ${peak.abs} of 65535)`);
  const notices = await ctx.read(`/node_modules/${ctx.npmName}/THIRD-PARTY-NOTICES.md`);
  assert.match(notices, /^## OpenJPEG \S+ \(@ai-ecoverse\/wasm-openjpeg 2\.5\.4-3, with fixes for CVE-2026-6192, CVE-2026-107080 and TEMP-1153269-522F63\)$/m, 'the OpenJPEG that is linked has the fixes no release has');
  console.log(`delegates: lossless round trips with AE 0: ${seen.join(', ')}; JPEG q100 4:4:4 PSNR ${psnr.abs} dB; lcms2 ICC round trip MAE ${back.norm}, PAE ${peak.abs}`);
}
