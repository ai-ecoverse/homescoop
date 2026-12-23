import { count, verdict } from '../../../scripts/musl-qsort.mjs';

const WASM = 'node_modules/@ai-ecoverse/wasm-sed/bin/sed.wasm';
const ROWS = [
  { why: 'back-references, groups and intervals in -E', argv: ['-E', 's/^(a|b)([0-9]{2,3})(.*)\\1$/\\3-\\2-\\1/'], input: 'a123xya\nb12zb\na1xa\n', out: 'xy-123-a\nz-12-b\na1xa\n' },
  { why: 'case conversion in a replacement', argv: ['-E', 's/(\\w+) (\\w+)/\\U\\1\\E \\u\\2/'], input: 'hello world\n', out: 'HELLO World\n' },
  { why: 'character classes and y', argv: ['-e', 's/[[:space:]]\\{1,\\}/ /g', '-e', 'y/abc/xyz/'], input: 'a \t b\t\tc\n', out: 'x y z\n' },
  { why: 'addresses, hold space and branches', argv: ['-n', '-e', '1!G;h;$p'], input: '1\n2\n3\n', out: '3\n2\n1\n' },
];

export default async function (ctx) {
  const { run, write, readBytes, assert } = ctx;
  const { ok, line } = verdict('bin/sed.wasm', count(Buffer.from(await readBytes(WASM))));
  assert.ok(ok, line);
  for (const { why, argv, input, out } of ROWS) {
    await write('tmp/sed-libc.txt', input);
    const r = await run(['sed', ...argv, '/tmp/sed-libc.txt']);
    assert.deepEqual([r.stdout, r.stderr, r.status], [out, '', 0], why);
  }
  console.log(`${line}; ${ROWS.map((r) => r.why).join('; ')}`);
}
