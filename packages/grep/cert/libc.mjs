import { count, verdict } from '../../../scripts/musl-qsort.mjs';

const WASM = 'node_modules/@ai-ecoverse/wasm-grep/bin/grep.wasm';
const INPUT = 'abcabc 10\nabcabd 7\nFoo\tbar\nstraße\n';
const ROWS = [
  { why: 'a back-reference', argv: ['-n', '\\(abc\\)\\1'], out: '1:abcabc 10\n' },
  { why: 'intervals and alternatives in -E', argv: ['-oE', '(ab[cd]){2}|[0-9]{1,2}$'], out: 'abcabc\n10\nabcabd\n7\n' },
  { why: 'classes, -i and -w', argv: ['-iw', 'foo[[:space:]]bar'], out: 'Foo\tbar\n' },
  { why: 'one character for ß in UTF-8', argv: ['-o', 'stra.e'], env: { LC_ALL: 'C.UTF-8' }, out: 'straße\n' },
];

export default async function (ctx) {
  const { run, write, readBytes, assert } = ctx;
  const { ok, line } = verdict('bin/grep.wasm', count(Buffer.from(await readBytes(WASM))));
  assert.ok(ok, line);
  await write('tmp/grep-libc.txt', INPUT);
  for (const { why, argv, env, out } of ROWS) {
    const r = await run(['grep', ...argv, '/tmp/grep-libc.txt'], { env });
    assert.deepEqual([r.stdout, r.stderr, r.status], [out, '', 0], why);
  }
  console.log(`${line}; ${ROWS.map((r) => r.why).join('; ')}`);
}
