import { count, verdict } from '../../../scripts/musl-qsort.mjs';

const WASM = 'node_modules/@ai-ecoverse/wasm-diffutils/bin/diff.wasm';
const DIR = '/tmp/diff-libc';
const N = 300;
const names = Array.from({ length: N }, (_, i) => `f${String((i * 7919) % 1009).padStart(4, '0')}`);

export default async function (ctx) {
  const { run, readBytes, assert } = ctx;
  const { ok, line } = verdict('bin/diff.wasm', count(Buffer.from(await readBytes(WASM))));
  assert.ok(ok, line);
  const sh = async (script) => {
    const r = await run(['bash', '-c', script], { cwd: '/tmp' });
    return [r.stdout, r.stderr, r.status];
  };
  assert.deepEqual(
    await sh(`rm -rf ${DIR} && mkdir -p ${DIR}/a ${DIR}/b && cd ${DIR} && for f in ${names.join(' ')}; do echo 1 > a/$f; echo 2 > b/$f; done && seq 1 2000 > x && seq 1 2 2000 > y && touch -d '2024-02-29 12:34:56.123' x`),
    ['', '', 0],
    'the fixture',
  );
  assert.deepEqual(await sh(`cd ${DIR} && diff -rq a b`), [names.toSorted().map((f) => `Files a/${f} and b/${f} differ\n`).join(''), '', 1], `diff -rq of ${N} files, in order of name`);
  assert.deepEqual(await sh(`cd ${DIR} && diff x y | head -4; diff x y | wc -l`), ['2d1\n< 2\n4d2\n< 4\n2000\n', '', 0], 'diff of 2,000 lines');
  assert.deepEqual(await sh(`cd ${DIR} && diff -u x y | { read -r l; echo "\${l%.*}"; }; date -r x $'+--- x\\t%Y-%m-%d %H:%M:%S'`), ['--- x\t2024-02-29 12:34:56\n--- x\t2024-02-29 12:34:56\n', '', 0], 'the file date in diff -u');
  assert.deepEqual(await sh("cd /tmp && diff -i <(printf 'A \\303\\204\\n') <(printf 'a \\303\\244\\n')"), ['', '', 0], 'diff -i folds multibyte characters');
  assert.deepEqual(await sh(`cd ${DIR} && printf '%s\\n' 1 2 3 4 5 > m; printf '%s\\n' 1 b 3 4 5 > o; printf '%s\\n' 1 b 3 4 9 > n; diff3 -m m o n; diff --color=always a/${names[0]} b/${names[0]}`), ['1\n2\n3\n4\n9\n\u001b[36m1c1\u001b[0m\n\u001b[31m< 1\u001b[0m\n---\n\u001b[32m> 2\u001b[0m\n', '', 1], 'diff3 runs diff; --color');
  console.log(`${line}; diff -rq, a 2,000 line diff, file dates, -i, diff3 and --color`);
}
