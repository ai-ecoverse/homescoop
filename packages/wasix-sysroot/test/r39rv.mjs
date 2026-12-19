const WANT = [
  'realloc shrink 4096->100: in_place=1 keeps=1 usable>=100=1',
  'realloc grow 64->1 MiB past a neighbour: moved=1 keeps=1',
  'realloc grow 1 MiB->2 MiB: keeps=1',
  'realloc SIZE_MAX-4096: NULL ENOMEM old intact=1',
  'realloc NULL 100: a block',
  'calloc (SIZE_MAX/2+2) x 2: NULL ENOMEM',
  'calloc 2^17 x 2^16: NULL ENOMEM',
  'calloc SIZE_MAX-4096 x 1: NULL ENOMEM',
  'calloc reuses a dirty 24-byte chunk: reused=1 zero=1',
  'calloc reuses a dirty 40000-byte chunk: reused=1 zero=1',
  'calloc reuses a dirty 300000-byte chunk: reused=1 zero=1',
  'malloc SIZE_MAX-4096: NULL ENOMEM',
  'posix_memalign 64 1000: 0 aligned=1',
  'posix_memalign 3 16: EINVAL',
  'posix_memalign 4096 SIZE_MAX-4096: ENOMEM',
  'aligned_alloc 256 512: aligned=1',
  'aligned_alloc 64 SIZE_MAX-4096: NULL ENOMEM',
  'r39rv done',
];

export default async function (ctx) {
  const { run, assert } = ctx;
  const r = await run(['r39rv'], { cwd: '/tmp' });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.deepEqual(r.stdout.trim().split('\n'), WANT, r.stdout);
  console.log(`r39rv (${ctx.variant}, slicc-kernel ${ctx.kernelVersion}): through opaque function pointers, realloc shrinks in place and grows past a neighbour by moving, keeping the bytes; realloc to SIZE_MAX-4096 is NULL ENOMEM with the old block intact; calloc overflows and huge requests are NULL ENOMEM; calloc zeroes reused dirty 24-, 40000- and 300000-byte chunks; malloc, posix_memalign (EINVAL for alignment 3) and aligned_alloc keep the contract`);
}
