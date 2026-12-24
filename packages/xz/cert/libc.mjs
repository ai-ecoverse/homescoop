const NOTICES = 'node_modules/@ai-ecoverse/wasm-xz/THIRD-PARTY-NOTICES.md';
const DIR = '/tmp/xz-libc';
const ROWS = [
  { why: 'xz -6e and xz --robot -lvv', script: `seq 1 100000 > t && xz -kf -6e t && xz --robot -l t.xz`, out: 'name\tt.xz\nfile\t1\t1\t18200\t588895\t0.031\tCRC64\t0\ntotals\t1\t1\t18200\t588895\t0.031\tCRC64\t0\t1\n' },
  { why: 'xz -l with sizes in KiB', script: `xz -l t.xz`, out: 'Strms  Blocks   Compressed Uncompressed  Ratio  Check   Filename\n    1       1     17.8 KiB    575.1 KiB  0.031  CRC64   t.xz\n' },
  { why: 'xz -dc of .xz, .lzma and an x86 filter with SHA-256', script: `same() { [[ $(cksum) == "$(cksum < t)" ]]; }; xz -dc t.xz | same && xz --format=lzma -kf t && xz -dc t.lzma | same && xz -C sha256 --x86 --lzma2=dict=1MiB < t | xz -dc | same && echo same`, out: 'same\n' },
];

export default async function (ctx) {
  const { run, read, assert } = ctx;
  const made = await run(['bash', '-c', `rm -rf ${DIR} && mkdir ${DIR}`]);
  assert.equal(made.status, 0, made.stderr);
  for (const { why, script, out } of ROWS) {
    const r = await run(['bash', '-c', script], { cwd: DIR });
    assert.deepEqual([r.stdout, r.stderr, r.status], [out, '', 0], why);
  }
  const heading = /^## (Emscripten \S+)/m.exec(await read(NOTICES))?.[1];
  assert.ok(heading === 'Emscripten 6.0.9', `THIRD-PARTY-NOTICES.md names ${heading}, not 6.0.9`);
  console.log(`${ROWS.map((r) => r.why).join('; ')}; ${heading}`);
}
