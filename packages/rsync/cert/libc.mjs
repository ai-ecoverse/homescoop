import { count, verdict } from '../../../scripts/musl-qsort.mjs';

const WASM = 'node_modules/@ai-ecoverse/wasm-rsync/bin/rsync.wasm';
const DIR = '/tmp/rsync-libc';
const N = 300;
const names = Array.from({ length: N }, (_, i) => `f${String((i * 7919) % 1009).padStart(4, '0')}`);

export default async function (ctx) {
  const { run, readBytes, assert } = ctx;
  const { ok, line } = verdict('bin/rsync.wasm', count(Buffer.from(await readBytes(WASM))));
  assert.ok(ok, line);
  const sh = async (script) => {
    const r = await run(['bash', '-c', script], { cwd: '/tmp' });
    return [r.stdout, r.stderr, r.status];
  };
  const listed = names.toSorted().map((f) => `${f}\n`).join('');
  assert.deepEqual(await sh(`rm -rf ${DIR} && mkdir -p ${DIR}/a && cd ${DIR} && for f in ${names.join(' ')}; do echo $f > a/$f; done && rsync -a --out-format=%n a/ b`), [`./\n${listed}`, '', 0], `rsync -a sends ${N} files in order of name`);
  assert.deepEqual(await sh(`cd ${DIR} && rsync -a --out-format=%n a/ b; echo changed > a/${names[5]}; rm a/${names[6]}; rsync -a --delete --out-format=%n a/ b; cat b/${names[5]}`), [`deleting ${names[6]}\n./\n${names[5]}\nchanged\n`, '', 0], 'a second run is quiet; --delete and a changed file');
  assert.deepEqual(await sh(`cd ${DIR} && printf '%s\\n' ${names.slice(10, 13).join(' ')} | rsync -a --files-from=- --out-format=%n a/ c && rsync -a --exclude='f0*' --include='f1*' --out-format=%n a/ d | wc -l && rsync -az --checksum --out-format=%n a/ b`), [`${names.slice(10, 13).toSorted().map((f) => `${f}\n`).join('')}${names.filter((f, i) => i !== 6 && !f.startsWith('f0')).length + 1}\n`, '', 0], '--files-from, --exclude, and -z with --checksum');
  console.log(`${line}; ${N} files in order, --delete, --files-from, --exclude, -z and --checksum`);
}
