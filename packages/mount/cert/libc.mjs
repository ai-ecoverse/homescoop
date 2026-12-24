const NOTICES = 'node_modules/@ai-ecoverse/wasm-mount/THIRD-PARTY-NOTICES.md';
const DIR = '/tmp/mount-libc';
const ROWS = [
  { why: 'mount -t tmpfs with a size, listed, then umount', script: `mkdir -p m && mount -t tmpfs -o size=1M tmpfs m && mount | while read -r l; do [[ $l == *" /tmp/mount-libc/m "* ]] && echo "$l"; done; echo hi > m/x && umount m && ls m && echo empty`, out: 'tmpfs on /tmp/mount-libc/m type tmpfs (rw,size=1M)\nempty\n' },
  { why: 'mount and umount explain what is wrong', script: `for c in 'mount -t nope a m' 'umount nope'; do $c 2>&1; echo $?; done`, out: 'mount: m: unknown filesystem type \'nope\'.\n32\numount: nope: not mounted.\n32\n' },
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
