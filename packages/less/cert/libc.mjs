import { count, verdict } from '../../../scripts/musl-qsort.mjs';

const WASM = 'node_modules/@ai-ecoverse/wasm-less/bin/less.wasm';
const FILE = '/tmp/less-libc.txt';
const LINES = Array.from({ length: 5000 }, (_, i) => `line ${i + 1} \u4e16\u754c`);

export default async function (ctx) {
  const { pty, write, readBytes, assert } = ctx;
  const { ok, line } = verdict('bin/less.wasm', count(Buffer.from(await readBytes(WASM))));
  assert.ok(ok, line);
  await write(FILE.slice(1), `${LINES.join('\n')}\n`);
  const r = await pty(['less', '-X', '-M', '-N', FILE], {
    cwd: '/tmp',
    cols: 80,
    rows: 10,
    steps: [
      { expect: 'lines 1-9/5000 0%' },
      { write: '50%' },
      { expect: 'lines \\d+-\\d+/5000 50%' },
      { write: '4321g' },
      { expect: '4321[^\\n]*line 4321 \u4e16\u754c' },
      { write: 'G' },
      { expect: '5000[^\\n]*line 5000 \u4e16\u754c' },
      { expect: '\\(END\\)' },
      { write: 'q' },
    ],
    timeoutMs: 20000,
  });
  assert.equal(r.status, 0, `less -M -N on 5,000 lines: status=${r.status} failed=${JSON.stringify(r.failedStep)} out=${JSON.stringify(r.out.slice(-600))}`);
  console.log(`${line}; less -M -N: line numbers, percentages, jumps and UTF-8 in a file of 5,000 lines`);
}
