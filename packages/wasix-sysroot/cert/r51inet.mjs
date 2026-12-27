export default async function ({ assert, run, variant, kernelVersion }) {
  const r = await run(['r51inet'], { cwd: '/tmp' });
  assert.deepEqual([r.stdout, r.status], ['c0000207 ffffffff\n', 0], r.stderr);
  console.log(`r51inet (${variant}, slicc-kernel ${kernelVersion}): inet_addr is declared and linked`);
}
