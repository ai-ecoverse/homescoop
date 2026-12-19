export const build = { side: 'r40side-lib' };

const ROW = (order) => `${order}: side data 2097152 + 65536 bytes, seeded=1, malloc 25296896 bytes in 80 blocks, overlap=0, bad=0, side sum same=1`;

export default async function (ctx) {
  const { run, assert, side } = ctx;
  if (!side) {
    const r = await run(['r40side'], { cwd: '/tmp' });
    assert.equal(r.stdout.trim(), 'r40side: no side module', `${r.stdout}${r.stderr}`);
    console.log(`r40side (${ctx.variant}): a static tree, no side module to dlopen`);
    return;
  }
  for (const [order, label] of [['first', 'dlopen first'], ['after', 'after a malloc']]) {
    const r = await run(['r40side', side, order], { cwd: '/tmp' });
    assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
    assert.equal(r.stdout.trim(), ROW(label), r.stdout);
  }
  console.log(`r40side (${ctx.variant}, slicc-kernel ${ctx.kernelVersion}): a PIE main dlopens a side module with 2 MiB of zeroed and 64 KiB of seeded static data, before its first malloc and after one; the seeded bytes arrive, both regions are filled, 25 MiB of malloc blocks (16 of 1 MiB, 64 of 4..256 KiB) overlap neither and leave them intact, and the side module reads the same bytes back`);
}
