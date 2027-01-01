export default async function ({ assert, run }) {
  const r = await run(['shut'], { cwd: '/tmp' });
  assert.equal(r.stdout, 'SHUT_RD 0, SHUT_WR 1, SHUT_RDWR 2\nafter shutdown(1): peer reads 0\nand can write 1\nwhich arrives 1\n', r.stderr);
  assert.equal(r.status, 0, r.stderr);
}
