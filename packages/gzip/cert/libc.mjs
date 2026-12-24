const NOTICES = 'node_modules/@ai-ecoverse/wasm-gzip/THIRD-PARTY-NOTICES.md';
const DIR = '/tmp/gzip-libc';
const ROWS = [
  { why: 'gzip -9 and -lv', script: `seq 1 100000 > t && touch -d '2024-02-29 12:34:56' t && gzip -9 -k t && gzip -lv t.gz`, out: 'method  crc     date  time           compressed        uncompressed  ratio uncompressed_name\ndefla c1100f0d Feb 29 12:34              215159              588895  63.5% t\n' },
  { why: 'gzip -1 and -d through pipes', script: `same() { [[ $(cksum) == "$(cksum < t)" ]]; }; gzip -1 < t | gzip -dc | same && echo same`, out: 'same\n' },
  { why: 'gzip -dN restores the name and the time', script: `mv t.gz x.gz && rm t && gzip -dN x.gz && ls && date -r t '+%F %T' && rm t`, out: 't\n2024-02-29 12:34:56\n' },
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
