import { count, verdict } from '../../../scripts/musl-qsort.mjs';

const WASM = 'node_modules/@ai-ecoverse/wasm-file/bin/file.wasm';
const KINDS = Array.from({ length: 200 }, (_, i) => (i * 73) % 211);
const MAGIC = KINDS.map((n) => `0\tstring\tKIND${String(n).padStart(3, '0')}${'x'.repeat(n % 7)}\tkind ${n}\n>16\tbelong\tx\t\\b, value %d\n>20\tbedouble\tx\t\\b, double %g\n>28\tldate\tx\t\\b, date %s\n`).join('');

export default async function (ctx) {
  const { run, write, readBytes, assert } = ctx;
  const { ok, line } = verdict('bin/file.wasm', count(Buffer.from(await readBytes(WASM))));
  assert.ok(ok, line);
  await write('tmp/file-libc.magic', MAGIC);
  const names = [];
  for (const n of [KINDS[0], KINDS[99], KINDS[199]]) {
    const data = Buffer.alloc(40);
    data.write(`KIND${String(n).padStart(3, '0')}${'x'.repeat(n % 7)}`);
    data.writeInt32BE(-7 * n, 16);
    data.writeDoubleBE(n / 4, 20);
    data.writeUInt32LE(1709210096, 28);
    names.push(`tmp/file-libc-${n}`);
    await write(names.at(-1), data);
  }
  const r = await run(['file', '-b', '-m', '/tmp/file-libc.magic', ...names.map((n) => `/${n}`)]);
  assert.deepEqual(
    [r.stdout.replace(/ (Thu|Fri) Feb 29 \d\d:\d\d:56 2024| (Thu|Fri) Mar +1 \d\d:\d\d:56 2024/g, ' DATE'), r.stderr, r.status],
    [[KINDS[0], KINDS[99], KINDS[199]].map((n) => `kind ${n}, value ${-7 * n || 0}, double ${n / 4}, date DATE\n`).join(''), '', 0],
    'a magic file with 200 sorted entries, numbers and dates',
  );
  console.log(`${line}; a magic file with 200 sorted entries, numbers and dates`);
}
