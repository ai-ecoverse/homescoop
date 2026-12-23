const NOTICES = 'node_modules/@ai-ecoverse/wasm-bzip2/THIRD-PARTY-NOTICES.md';
const RECOVER = 'node_modules/@ai-ecoverse/wasm-bzip2/bin/bzip2recover.wasm';
const CONST_49999 = Buffer.from([0x41, 0xcf, 0x86, 0x03]);
const DIR = '/tmp/bzip2-libc';
const ROWS = [
  { why: 'bzip2 -1 to -9 through pipes', script: `same() { [[ $(cksum) == "$(cksum < t)" ]]; }; for i in $(seq 1 30000); do echo "line $i $((i * 7919 % 100003))"; done > t && for l in 1 5 9; do bzip2 -$l < t | bzip2 -dc | same && echo $l; done`, out: '1\n5\n9\n' },
  { why: 'bzip2recover gets every block back', script: `same() { [[ $(cksum) == "$(cksum < t)" ]]; }; bzip2 -1 -kf t && rm -f rec* && bzip2recover t.bz2 2> log && ls rec* | wc -l && bzip2 -dc rec*t.bz2 | same && head -1 log && tail -1 log`, out: '5\nbzip2recover 1.0.8: extracts blocks from damaged .bz2 files.\nbzip2recover: finished\n' },
];

export default async function (ctx) {
  const { run, read, readBytes, assert } = ctx;
  const made = await run(['bash', '-c', `rm -rf ${DIR} && mkdir ${DIR}`]);
  assert.equal(made.status, 0, made.stderr);
  for (const { why, script, out } of ROWS) {
    const r = await run(['bash', '-c', script], { cwd: DIR });
    assert.deepEqual([r.stdout, r.stderr, r.status], [out, '', 0], why);
  }
  assert.ok(Buffer.from(await readBytes(RECOVER)).includes(CONST_49999), 'bzip2recover.wasm compares the block count with BZ_MAX_HANDLED_BLOCKS - 1 (bzip2recover-cve-2026-42250.patch)');
  const heading = /^## (Emscripten \S+)/m.exec(await read(NOTICES))?.[1];
  assert.ok(heading === 'Emscripten 6.0.9', `THIRD-PARTY-NOTICES.md names ${heading}, not 6.0.9`);
  console.log(`${ROWS.map((r) => r.why).join('; ')}; the fix for CVE-2026-42250; ${heading}`);
}
