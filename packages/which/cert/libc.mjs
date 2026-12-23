const NOTICES = 'node_modules/@ai-ecoverse/wasm-which/THIRD-PARTY-NOTICES.md';
const DIR = '/tmp/which-libc';
const ROWS = [
  { why: 'which -a on two directories, one relative', script: `mkdir -p a b && for d in a b; do echo x > $d/zz && chmod 755 $d/zz; done && PATH=$PATH:$PWD/a:b which -a zz`, out: '/tmp/which-libc/a/zz\n/tmp/which-libc/b/zz\n' },
  { why: 'which --read-alias', script: `echo "alias ll='ls -l'" | which -i ll | head -1`, out: 'alias ll=\'ls -l\'\n' },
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
