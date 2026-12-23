const XZ = Buffer.from('/Td6WFoAAAFpIt42BMAWEiEBHAAAAAAAAAAAAG7BVYkBABFwYWNrZWQgYnkgbGlibHptYQoAAADwt0nQAAEuEk/NONiQQpkNAQAAAAABWVo=', 'base64');
const BZ2 = Buffer.from('QlpoOTFBWSZTWR1JTQoAAAFRgAAQQAASIkAQIAAxDAghpo2o5kODxdyRThQkB1JTQoA=', 'base64');
const LZMA = Buffer.from('XQAAAAT//////////wA4GEiZzVwcJQXkPJJsN6Q911zbc7bP///dUQAA', 'base64');
const flip = (bytes, at) => {
  const out = Buffer.from(bytes);
  out[at] ^= 0x10;
  return out;
};
const xz = 'XZ compressed data, checksum CRC32';
const bz2 = 'bzip2 compressed data, block size = 900k';

const rows = [
  ['a .lzma', LZMA, 'ASCII text (LZMA compressed data, streamed)'],
  ['two .xz in a row', Buffer.concat([XZ, XZ]), `ASCII text (${xz})`],
  ['two .bz2 in a row', Buffer.concat([BZ2, BZ2]), `ASCII text (${bz2})`],
  ['an .xz that ends early', XZ.subarray(0, 40), `ASCII text, with no line terminators (${xz})`],
  ['an .xz with a changed data byte', flip(XZ, 30), `ERROR:[xzlib: unxz error 9] (${xz})`],
  ['an .xz with a changed checksum', flip(XZ, 49), `ERROR:[xzlib: unxz error 9] (${xz})`],
  ['a .bz2 that ends early', BZ2.subarray(0, 30), `empty (${bz2})`],
  ['a .bz2 with a changed byte', flip(BZ2, 25), `ERROR:[bzlib: bunzip error -4] (${bz2})`],
];

export default async function (ctx) {
  const { run, read, assert, npmName } = ctx;
  const cwd = '/home/compressed';
  const mk = await run(['mkdir', '-p', cwd], { cwd: '/home' });
  assert.equal(mk.status, 0, `mkdir stderr=${mk.stderr}`);
  for (const [what, bytes, want] of rows) {
    const w = await run(['bash', '-c', 'base64 -d > data'], { cwd, stdin: bytes.toString('base64') });
    assert.equal(w.status, 0, `write ${what} stderr=${w.stderr}`);
    const r = await run(['file', '-b', '-z', 'data'], { cwd });
    assert.deepEqual([r.status, r.stdout, r.stderr], [0, `${want}\n`, ''], what);
  }
  const notices = await read(`/node_modules/${npmName}/THIRD-PARTY-NOTICES.md`);
  const libs = notices.split('\n').filter((l) => /^## (zlib|bzip2|XZ) /.test(l));
  assert.deepEqual(libs, [
    '## zlib 1.4 (@ai-ecoverse/wasm-zlib)',
    '## bzip2 / libbzip2 1.0.8 (@ai-ecoverse/wasm-bzip2)',
    '## XZ Utils / liblzma 5.8.5 (@ai-ecoverse/wasm-xz; liblzma is 0BSD)',
  ], `the decompression libraries in THIRD-PARTY-NOTICES.md: ${libs.join(' | ')}`);
  console.log(`compressed: file -z describes ${rows.length} whole, repeated, cut and changed .xz, .bz2 and .lzma files as 5.48.0-1 does, and the notices name liblzma 5.8.5`);
}
