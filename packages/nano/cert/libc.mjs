import { count, verdict } from '../../../scripts/musl-qsort.mjs';

const WASM = 'node_modules/@ai-ecoverse/wasm-nano/bin/nano.wasm';
const DIR = '/tmp/nano-libc';
const names = Array.from({ length: 30 }, (_, i) => `n${String((i * 7) % 31).padStart(2, '0')}.txt`);
const text = (out) => out.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, ' ').replace(/\x1b[()][A-Z0-9]/g, '');

export default async function (ctx) {
  const { run, pty, readBytes, assert } = ctx;
  const { ok, line } = verdict('bin/nano.wasm', count(Buffer.from(await readBytes(WASM))));
  assert.ok(ok, line);
  const sh = (script) => run(['bash', '-c', script], { cwd: '/tmp' });
  const setup = await sh(`rm -rf ${DIR} && mkdir -p ${DIR}/d && cd ${DIR}/d && for f in ${names.join(' ')}; do echo "in $f" > $f; done; for i in {1..3000}; do echo "line $i \u4e16\u754c"; done > ../big`);
  assert.equal(setup.status, 0, setup.stderr);

  const edit = await pty(['nano', '-l', 'big'], {
    cwd: DIR,
    steps: [
      { expect: '\\[ Read 3000 lines \\]' },
      { write: '\x1bd' },
      { expect: '3001 lines, +9000 words, +\\d+ characters|3000 lines, +9000 words, +\\d+ characters' },
      { write: '\x1f2500,1\r' },
      { sleepMs: 300, write: '\x03' },
      { expect: '\\[ line 2500/3001 ' },
      { write: '\x17\x1br^line 29(9.) \r' },
      { sleepMs: 300, write: '\x03' },
      { expect: '\\[ line 2990/3001 ' },
      { write: '\x0b' },
      { sleepMs: 300, write: '\x13' },
      { expect: '\\[ Wrote 2999 lines \\]' },
      { write: '\x18' },
    ],
    timeoutMs: 30000,
  });
  assert.equal(edit.status, 0, `nano -l on 3,000 lines: status=${edit.status} failed=${JSON.stringify(edit.failedStep)} out=${JSON.stringify(text(edit.out).slice(-600))}`);
  const left = await sh(`cd ${DIR} && wc -l < big && head -n 2990 big | tail -n 2`);
  assert.equal(left.stdout, '2999\nline 2989 \u4e16\u754c\nline 2991 \u4e16\u754c\n', 'a line found with a regular expression is cut, and the rest is saved');

  const browse = await pty(['nano'], {
    cwd: `${DIR}/d`,
    cols: 80,
    rows: 40,
    steps: [{ write: '\x12' }, { expect: 'File to insert' }, { write: '\x14' }, { expect: 'n30\\.txt' }, { sleepMs: 300, write: '\x18' }, { sleepMs: 300, write: '\x03' }, { expect: 'Cancelled' }, { write: '\x18' }],
    timeoutMs: 30000,
  });
  const seen = [...new Set(text(browse.out).match(/n\d\d\.txt/g))];
  assert.deepEqual([browse.status, seen], [0, names.toSorted()], `nano's file browser sorts ${names.length} files: failed=${JSON.stringify(browse.failedStep)} out=${JSON.stringify(text(browse.out).slice(-600))}`);
  console.log(`${line}; nano -l with 3,000 lines: count, go to line, regular expression, cut and save; the file browser sorts ${names.length} files`);
}
