import { count, verdict } from '../../../scripts/musl-qsort.mjs';

const WASM = 'node_modules/@ai-ecoverse/wasm-tar/bin/tar.wasm';
const DIR = '/tmp/tar-libc';
const N = 300;
const names = Array.from({ length: N }, (_, i) => `f${String((i * 7919) % 1009).padStart(4, '0')}`);

export default async function (ctx) {
  const { run, readBytes, assert } = ctx;
  const { ok, line } = verdict('bin/tar.wasm', count(Buffer.from(await readBytes(WASM))));
  assert.ok(ok, line);
  const sh = async (script) => {
    const r = await run(['bash', '-c', script], { cwd: '/tmp' });
    return [r.stdout, r.stderr, r.status];
  };
  assert.deepEqual(await sh(`rm -rf ${DIR} && mkdir -p ${DIR}/d && cd ${DIR}/d && for f in ${names.join(' ')}; do echo $f > $f; done && cd .. && tar --sort=name -cf a.tar d && tar -tf a.tar`), [['d/', ...names.toSorted().map((f) => `d/${f}`)].map((l) => `${l}\n`).join(''), '', 0], `tar --sort=name with ${N} files`);
  assert.deepEqual(await sh(`cd ${DIR} && for z in -z -j -J; do tar $z -cf a.tz d && tar $z -tf a.tz | wc -l && tar $z -xOf a.tz d/${names[9]}; done`), [`${N + 1}\n${names[9]}\n`.repeat(3), '', 0], '-z, -j and -J, which start gzip, bzip2 and xz');
  assert.deepEqual(await sh(`cd ${DIR} && tar -tf a.tar --wildcards 'd/f00*' | wc -l && tar --transform 's,^d/f\\(.*\\)$,new/\\1.txt,' -cf - d/${names[1]} | tar -tf - && tar -rf a.tar --mtime='2024-02-29 12:34:56 UTC' d/${names[2]} && tar -df a.tar d/${names[2]}; tar --utc -tvf a.tar | tail -1`), [`${names.filter((n) => n.startsWith('f00')).length}\nnew/${names[1].slice(1)}.txt\nd/${names[2]}: Mod time differs\n-rw-r--r-- root/root         6 2024-02-29 12:34 d/${names[2]}\n`, '', 0], '--wildcards, --transform, -r with --mtime, -d and --utc');
  console.log(`${line}; --sort=name with ${N} files, -z, -j, -J, --wildcards, --transform, -r, --mtime and -d`);
}
