import { count, verdict } from '../../../scripts/musl-qsort.mjs';

const WASM = 'node_modules/@ai-ecoverse/wasm-tree/bin/tree.wasm';
const DIR = '/tmp/tree-libc';
const N = 300;
const names = Array.from({ length: N }, (_, i) => `f${String((i * 7919) % 1009).padStart(4, '0')}`);
const sorted = names.toSorted();

export default async function (ctx) {
  const { run, readBytes, assert } = ctx;
  const { ok, line } = verdict('bin/tree.wasm', count(Buffer.from(await readBytes(WASM))));
  assert.ok(ok, line);
  const made = await run(['bash', '-c', `rm -rf ${DIR} && mkdir ${DIR} && cd ${DIR} && for f in ${names.join(' ')}; do printf %s "\${f%?}" > $f; done && printf 123456789 > ${names[7]} && printf 1 > ${names[70]} && TZ=UTC touch -d '2024-02-29 12:34:56' ${sorted[0]}`]);
  assert.deepEqual([made.stdout, made.stderr, made.status], ['', '', 0], 'the fixture');
  const tree = async (...args) => {
    const r = await run(['tree', '-i', '--noreport', ...args, DIR], { env: { LC_ALL: 'C', TZ: 'UTC' } });
    assert.deepEqual([r.stderr, r.status], ['', 0], `tree ${args.join(' ')}`);
    return r.stdout.split('\n').slice(1, -1);
  };
  assert.deepEqual(await tree(), sorted, `${N} files in order of name`);
  assert.deepEqual(await tree('-r'), sorted.toReversed(), '-r: the other way round');
  const bySize = await tree('--sort=size');
  assert.deepEqual([bySize[0], bySize.at(-1)], [names[7], names[70]], '--sort=size: the largest first, the smallest last');
  assert.deepEqual(bySize.toSorted(), sorted, '--sort=size: every file once');
  assert.deepEqual(await tree('-D', '--timefmt', '%Y-%m-%d %H:%M:%S %j %a', '-P', sorted[0]), [`[2024-02-29 12:34:56 060 Thu]  ${sorted[0]}`], '-D --timefmt in UTC');
  console.log(`${line}; ${N} files by name, reversed and by size; -D --timefmt`);
}
