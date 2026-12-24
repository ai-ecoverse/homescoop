const NOTICES = 'node_modules/@ai-ecoverse/wasm-xxd/THIRD-PARTY-NOTICES.md';
const FILE = '/tmp/xxd-libc.bin';
const DATA = Buffer.from('Hello, world\n\0\xffabc', 'latin1');
const WHAT = 'xxd, -b, -i, -p, -e, -s -5 -l 3 and -E, and -r into an existing file';
const ROWS = [
  [[], '00000000: 4865 6c6c 6f2c 2077 6f72 6c64 0a00 ff61  Hello, world...a\n00000010: 6263                                     bc\n'],
  [['-b', '-c8', '-l8'], '00000000: 01001000 01100101 01101100 01101100 01101111 00101100 00100000 01110111  Hello, w\n'],
  [['-i'], 'unsigned char _tmp_xxd_libc_bin[] = {\n  0x48, 0x65, 0x6c, 0x6c, 0x6f, 0x2c, 0x20, 0x77, 0x6f, 0x72, 0x6c, 0x64,\n  0x0a, 0x00, 0xff, 0x61, 0x62, 0x63\n};\nunsigned int _tmp_xxd_libc_bin_len = 18;\n'],
  [['-p'], '48656c6c6f2c20776f726c640a00ff616263\n'],
  [['-e', '-g4'], '00000000: 6c6c6548 77202c6f 646c726f 61ff000a  Hello, world...a\n00000010:     6362                             bc\n'],
  [['-s', '-5', '-l', '3'], '0000000d: 00ff 61                                  ..a\n'],
  [['-E', '-l16'], '00000000: 4865 6c6c 6f2c 2077 6f72 6c64 0a00 ff61  ..%%?...?.%..../\n'],
];

export default async function (ctx) {
  const { run, read, readBytes, write, assert } = ctx;
  await write(FILE.slice(1), DATA);
  for (const [args, out] of ROWS) {
    const r = await run(['xxd', ...args, FILE], { cwd: '/tmp' });
    assert.deepEqual([r.stdout, r.stderr, r.status], [out, '', 0], `xxd ${args.join(' ')}`);
  }
  await write('tmp/xxd-libc.hex', '00000003: 58 59\n');
  const r = await run(['xxd', '-r', '/tmp/xxd-libc.hex', FILE], { cwd: '/tmp' });
  assert.deepEqual([r.stdout, r.stderr, r.status], ['', '', 0], 'xxd -r into an existing file');
  assert.equal(Buffer.from(await readBytes(FILE.slice(1))).toString('latin1'), 'HelXY, world\n\0\xffabc', 'xxd -r changes two bytes in place');
  const heading = /^## (Emscripten \S+)/m.exec(await read(NOTICES))?.[1];
  assert.ok(heading === 'Emscripten 6.0.9', `THIRD-PARTY-NOTICES.md names ${heading}, not 6.0.9`);
  console.log(`${WHAT}; ${heading}`);
}
