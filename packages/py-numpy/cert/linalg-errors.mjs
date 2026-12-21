import { pythonUnderTest } from '../../../scripts/browser-cert/py-import.mjs';

const SCRIPT = String.raw`
import json
import numpy as np
out = {}
def attempt(name, f):
    try:
        r = f()
        parts = r if isinstance(r, tuple) else (r,)
        out[name] = ["ok", any(bool(np.isnan(np.asarray(p)).any()) for p in parts if np.asarray(p).dtype.kind in "fc")]
    except np.linalg.LinAlgError as e:
        out[name] = ["LinAlgError", str(e)]
S = np.array([[1.0, 2.0], [2.0, 4.0]])
A = np.array([[3.0, 1.0], [1.0, 2.0]])
N = np.array([[np.nan, 1.0], [1.0, 1.0]])
N3 = np.full((3, 3), np.nan)
def good():
    return [round(v, 9) + 0.0 for v in np.linalg.solve(A, np.array([9.0, 8.0])).tolist()]
attempt("solve_singular", lambda: np.linalg.solve(S, np.array([1.0, 2.0])))
attempt("inv_singular", lambda: np.linalg.inv(S))
attempt("inv_singular_f32", lambda: np.linalg.inv(S.astype(np.float32)))
attempt("inv_singular_c128", lambda: np.linalg.inv(S.astype(np.complex128)))
attempt("cholesky_nonpd", lambda: np.linalg.cholesky(np.array([[1.0, 2.0], [2.0, 1.0]])))
attempt("inv_batch_one_singular", lambda: np.linalg.inv(np.stack([np.eye(2), S])))
attempt("matrix_power_singular", lambda: np.linalg.matrix_power(S, -1))
attempt("tensorsolve_singular", lambda: np.linalg.tensorsolve(np.zeros((2, 2, 2, 2)), np.ones((2, 2))))
attempt("tensorinv_singular", lambda: np.linalg.tensorinv(np.zeros((2, 2, 2, 2)), ind=2))
batch = np.tile(A, (1000, 1, 1))
batch[537] = S
attempt("inv_batch1000_one_singular", lambda: np.linalg.inv(batch))
attempt("solve_batch1000_one_singular", lambda: np.linalg.solve(batch, np.ones((1000, 2, 1))))
pd = np.tile(A, (1000, 1, 1))
pd[999] = np.array([[1.0, 2.0], [2.0, 1.0]])
attempt("cholesky_batch1000_one_nonpd", lambda: np.linalg.cholesky(pd))
nb = np.tile(A, (1000, 1, 1))
nb[1] = N
attempt("svd_batch1000_one_nan", lambda: np.linalg.svd(nb))
out["after_batch"] = good()
attempt("svd_nan", lambda: np.linalg.svd(N))
attempt("svd_nan_f32", lambda: np.linalg.svd(N.astype(np.float32)))
attempt("svd_nan_c128", lambda: np.linalg.svd(N.astype(np.complex128)))
attempt("svd_nan_values", lambda: np.linalg.svd(N, compute_uv=False))
attempt("svdvals_nan", lambda: np.linalg.svdvals(N))
attempt("pinv_nan", lambda: np.linalg.pinv(N))
attempt("matrix_rank_nan", lambda: np.linalg.matrix_rank(N))
attempt("norm2_nan", lambda: np.linalg.norm(N, 2))
attempt("lstsq_nan", lambda: np.linalg.lstsq(N, np.ones(2)))
attempt("lstsq_nan_c128", lambda: np.linalg.lstsq(N.astype(np.complex128), np.ones(2, dtype=np.complex128)))
attempt("eigh_nan", lambda: np.linalg.eigh(N3))
attempt("eigvalsh_nan", lambda: np.linalg.eigvalsh(N3))
attempt("eig_nan", lambda: np.linalg.eig(N))
attempt("eigvals_nan", lambda: np.linalg.eigvals(N))
attempt("qr_nan", lambda: np.linalg.qr(N))
attempt("qr_nan_r", lambda: np.linalg.qr(N, mode="r"))
x = np.linalg.solve(A, np.array([9.0, 8.0]))
out["solve_good"] = [round(v, 9) + 0.0 for v in x.tolist()]
out["inv_good"] = bool(np.allclose(np.linalg.inv(A) @ A, np.eye(2)))
out["cholesky_good"] = bool(np.allclose(np.linalg.cholesky(A) @ np.linalg.cholesky(A).T, A))
out["matrix_power_good"] = bool(np.allclose(np.linalg.matrix_power(A, -1) @ A, np.eye(2)))
out["tensorsolve_good"] = bool(np.allclose(np.linalg.tensorsolve(np.eye(4).reshape(2, 2, 2, 2), np.arange(4.0).reshape(2, 2)), np.arange(4.0).reshape(2, 2)))
u, s, vt = np.linalg.svd(A)
w, v = np.linalg.eigh(A)
out["svd_good"] = bool(np.allclose((u * s) @ vt, A))
out["eigh_good"] = bool(np.allclose(A @ v, v * w))
out["lstsq_good"] = [round(t, 9) + 0.0 for t in np.linalg.lstsq(A, np.array([9.0, 8.0]))[0].tolist()]
out["after_failure"] = good()
print(json.dumps(out))
`;

const LINUX = {
  solve_singular: 'Singular matrix',
  inv_singular: 'Singular matrix',
  inv_singular_f32: 'Singular matrix',
  inv_singular_c128: 'Singular matrix',
  inv_batch_one_singular: 'Singular matrix',
  matrix_power_singular: 'Singular matrix',
  tensorsolve_singular: 'Singular matrix',
  tensorinv_singular: 'Singular matrix',
  inv_batch1000_one_singular: 'Singular matrix',
  solve_batch1000_one_singular: 'Singular matrix',
  cholesky_nonpd: 'Matrix is not positive definite',
  cholesky_batch1000_one_nonpd: 'Matrix is not positive definite',
  svd_batch1000_one_nan: 'SVD did not converge',
  svd_nan: 'SVD did not converge',
  svd_nan_f32: 'SVD did not converge',
  svd_nan_c128: 'SVD did not converge',
  svd_nan_values: 'SVD did not converge',
  svdvals_nan: 'SVD did not converge',
  pinv_nan: 'SVD did not converge',
  matrix_rank_nan: 'SVD did not converge',
  norm2_nan: 'SVD did not converge',
  lstsq_nan: 'SVD did not converge in Linear Least Squares',
  lstsq_nan_c128: 'SVD did not converge in Linear Least Squares',
  eigh_nan: 'Eigenvalues did not converge',
  eigvalsh_nan: 'Eigenvalues did not converge',
  eig_nan: 'Array must not contain infs or NaNs',
  eigvals_nan: 'Array must not contain infs or NaNs',
};

export default async function (ctx) {
  const { run, write, assert } = ctx;
  const python = await pythonUnderTest(ctx);
  await write('/tmp/numpy_linalg_errors.py', SCRIPT);
  const r = await run(['python3', '/tmp/numpy_linalg_errors.py'], { cwd: '/tmp' });
  assert.equal(r.status, 0, `rc=${r.status} stderr=${r.stderr}`);
  const out = JSON.parse(r.stdout.trim().split('\n').pop());
  const want = {
    ...Object.fromEntries(Object.entries(LINUX).map(([k, message]) => [k, ['LinAlgError', message]])),
    qr_nan: ['ok', true],
    qr_nan_r: ['ok', true],
    solve_good: [2, 3],
    inv_good: true,
    cholesky_good: true,
    matrix_power_good: true,
    tensorsolve_good: true,
    svd_good: true,
    eigh_good: true,
    lstsq_good: [2, 3],
    after_batch: [2, 3],
    after_failure: [2, 3],
  };
  const wrong = Object.keys(want)
    .filter((k) => JSON.stringify(out[k]) !== JSON.stringify(want[k]))
    .map((k) => `${k}: ${JSON.stringify(out[k])}, Linux numpy 2.5.4: ${JSON.stringify(want[k])}`);
  assert.deepEqual(wrong, [], `numpy.linalg differs from Linux numpy 2.5.4 in ${wrong.length} of ${Object.keys(want).length} rows:\n${wrong.join('\n')}`);
  console.log(`numpy.linalg on wasix-python ${python} raises Linux numpy 2.5.4's LinAlgError for ${Object.keys(LINUX).length} calls: singular solve/inv/matrix_power(-1)/tensorsolve/tensorinv and one singular matrix of 1000, a non-PD cholesky, svd/svdvals/pinv/matrix_rank/norm(2) of a NaN matrix and one of 1000, lstsq, eigh and eigvalsh non-convergence, eig/eigvals' finiteness check; qr of a NaN matrix returns NaN as on Linux; good matrices solve, factor and decompose before and after a failure`);
}
