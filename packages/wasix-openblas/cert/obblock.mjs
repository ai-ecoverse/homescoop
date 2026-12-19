const GEMM = [
  'dgemm_ NN 97x97x97 beta=0',
  'dgemm_ NN 301x97x257',
  'dgemm_ NT 301x97x257',
  'dgemm_ TN 301x97x257',
  'dgemm_ TT 301x97x257',
  'dgemm_ NN 301x1x257',
  'dgemm_ TN 1x97x257',
  'dgemm_ NT 5x8195x3',
  'cblas_dgemm RowMajor TN 301x97x257',
  'sgemm_ NN 301x97x257',
  'sgemm_ TT 301x97x257',
  'zgemm_ NN 131x67x257',
  'zgemm_ NT 131x67x257',
  'zgemm_ NC 131x67x257',
  'zgemm_ TN 131x67x257',
  'zgemm_ CN 131x67x257',
  'zgemm_ CC 131x67x257',
  'cblas_zdotc_sub n=1001 incx=1 incy=1',
  'cblas_zdotc_sub n=37 incx=2 incy=3',
];

const LAPACK = [
  'dgesdd_ S 301x97',
  'dgesdd_ A 97x131',
  'dgesdd_ N 131x97',
  'dgesvd_ S 131x97',
  'dgesvd_ A 97x131',
  'dsyevd_ V L n=150',
  'dsyevd_ N U n=150',
  'ssyevd_ V L n=64',
  'zheevd_ V L n=80',
  'dgetrf_ n=301',
  'dgetri_ n=301',
  'dgetri_ tridiag(-1,2,-1) n=97',
  'dgetrf_ singular n=301',
  'dgesv_ n=301 nrhs=7',
  'dpotrf_ L tridiag(-1,2,-1) n=509',
  'dpotrf_ U tridiag(-1,2,-1) n=509',
  'dpotrf_ L dense SPD n=301',
  'dpotrf_ U dense SPD n=301',
  'dpotrf_ L not positive definite n=301',
  'dpotrf_ U not positive definite n=301',
  'zpotrf_ L n=131',
  'zpotrf_ L not positive definite n=131',
  'zpotrf_ U n=131',
  'zpotrf_ U not positive definite n=131',
  'zgesv_ n=131 nrhs=3',
];

const ROWS = [...GEMM, ...LAPACK];

export default async function ({ run, assert }) {
  assert.equal((await run(['mkdir', '-p', '/home/obblock'])).status, 0);
  const r = await run(['obblock-pic'], { cwd: '/home/obblock' });
  const out = `rc=${r.status} stdout=${r.stdout} stderr=${r.stderr}`;
  const verdicts = r.stdout.split('\n').map((l) => l.match(/^(.+?): (ok|BAD) \(/)).filter(Boolean);
  const failing = ROWS.filter((name) => !verdicts.some(([, row, v]) => row === name && v === 'ok'));
  assert.deepEqual(failing, [], `rows not ok: ${out}`);
  assert.deepEqual(verdicts.map(([, row]) => row), ROWS, `the probe's rows, in order: ${out}`);
  assert.match(r.stdout, new RegExp(`^obblock ok ${ROWS.length} rows, 0 bad$`, 'm'), out);
  assert.equal(r.status, 0, out);
}
