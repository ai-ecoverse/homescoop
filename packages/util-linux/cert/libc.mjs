import { count, verdict } from '../../../scripts/musl-qsort.mjs';

const BIN = 'node_modules/@ai-ecoverse/wasm-util-linux/bin';
const ROWS = [
  { why: 'column -J', argv: ['column', '-t', '-s:', '-N', 'X,Y', '-J'], input: 'b:2\na:10\n', out: '{\n   "table": [\n      {\n         "x": "b",\n         "y": "2"\n      },{\n         "x": "a",\n         "y": "10"\n      }\n   ]\n}\n' },
  { why: 'column -H', argv: ['column', '-t', '-N', 'ONE,TWO', '-H', 'ONE'], input: 'a b\nc d\n', out: 'TWO\nb\nd\n' },
  { why: 'column -c fills columns', argv: ['column', '-c', '40'], input: `${Array.from({ length: 30 }, (_, i) => i + 1).join('\n')}\n`, out: `${Array.from({ length: 6 }, (_, row) => Array.from({ length: 5 }, (_, col) => col * 6 + row + 1).join('\t')).join('\n')}\n` },
  { why: 'hexdump -e with %x and %_p', argv: ['hexdump', '-e', '4/1 "%02x " "|" 4/1 "%_p" "\\n"'], input: 'AAAAhell', out: '41 41 41 41|hell\n' },
  { why: 'hexdump -e with a float', argv: ['hexdump', '-e', '1/4 "%e" "\\n"'], input: 'abcd', out: '1.677800e+22\n' },
  { why: 'rev of multibyte characters', argv: ['rev'], input: 'Grüße, 世界\n', out: '界世 ,eßürG\n' },
];

export default async function (ctx) {
  const { run, readBytes, assert } = ctx;
  const lines = [];
  for (const name of ['column', 'hexdump']) {
    const { ok, line } = verdict(`bin/${name}.wasm`, count(Buffer.from(await readBytes(`${BIN}/${name}.wasm`))));
    assert.ok(ok, line);
    lines.push(line);
  }
  for (const { why, argv, input, out } of ROWS) {
    const r = await run(argv, { stdin: input });
    assert.deepEqual([r.stdout, r.stderr, r.status], [out, '', 0], why);
  }
  console.log(`${lines.join('; ')}; ${ROWS.map((r) => r.why).join('; ')}`);
}
