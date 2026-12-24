const NOTICES = 'node_modules/@ai-ecoverse/wasm-patch/THIRD-PARTY-NOTICES.md';
const DIR = '/tmp/patch-libc';
const ROWS = [
  { why: 'patch -Z sets the time from the header', script: `printf 'a\\nb\\nc\\n' > f && printf -- '--- f\\t2024-01-01 00:00:00.000000000 +0000\\n+++ f\\t2024-02-29 13:34:56.000000000 +0100\\n@@ -1,3 +1,3 @@\\n a\\n-b\\n+B\\n c\\n' > p && touch -d '2024-01-01 00:00:00 UTC' f && patch -Z f < p && cat f && date -u -r f '+%F %T'`, out: 'patching file f\na\nB\nc\n2024-02-29 12:34:56\n' },
  { why: 'patch -R -b', script: `patch -R -b f < p && cat f && ls f*`, out: 'patching file f\na\nb\nc\nf\nf.orig\n' },
  { why: 'a hunk that moved', script: `n=0; seq 1 40 > h && { seq 101 104; cat h; } > g && printf -- '--- g\\n+++ g\\n@@ -17,7 +17,7 @@\\n 17\\n 18\\n 19\\n-20\\n+x\\n 21\\n 22\\n 23\\n' > q && patch g < q && while read -r l; do [[ $l == x ]] && echo "line $n"; n=$((n + 1)); done < g`, out: 'patching file g\nHunk #1 succeeded at 21 (offset 4 lines).\nline 23\n' },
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
