import { pythonUnderTest } from '../../../scripts/browser-cert/py-import.mjs';

const SCRIPT = String.raw`
import json
import numpy as np
rng = np.random.default_rng(7)
out = {}
for n in (26, 64, 200):
    a = rng.standard_normal((n, n)); s = a + a.T
    w, v = np.linalg.eigh(s)
    u, sv, vt = np.linalg.svd(a)
    out[n] = [bool(np.allclose(s @ v, v * w, atol=1e-8)), bool(np.allclose((u * sv) @ vt, a, atol=1e-8)),
              bool(np.allclose(np.linalg.eigvalsh(s), w)), bool(np.all(np.diff(sv) <= 1e-12))]
g = np.random.default_rng(11)
n = 120
a = g.standard_normal((n, n))
t = g.standard_normal((200, n))
b = g.standard_normal(n)
y = g.standard_normal(200)
c = g.standard_normal((n, n)) + 1j * g.standard_normal((n, n))
f = g.standard_normal((n, n)).astype(np.float32)
f = f + f.T
err = {}
w, v = np.linalg.eig(a)
err["eig"] = float(np.abs(a @ v - v * w).max())
q, r = np.linalg.qr(a)
err["qr"] = float(np.abs(q @ r - a).max())
err["qr_orthogonal"] = float(np.abs(q.T @ q - np.eye(n)).max())
qt, rt = np.linalg.qr(t)
err["qr_tall"] = float(np.abs(qt @ rt - t).max())
x, res, rank, _ = np.linalg.lstsq(a, b)
err["lstsq"] = float(np.abs(a @ x - b).max())
xt, rest, rankt, _ = np.linalg.lstsq(t, y)
err["lstsq_normal"] = float(np.abs(t.T @ (t @ xt - y)).max())
err["lstsq_residual"] = float(abs(rest[0] - np.sum((t @ xt - y) ** 2)))
p = np.linalg.pinv(a)
err["pinv"] = float(np.abs(a @ p @ a - a).max())
err["pinv_inverse"] = float(np.abs(p @ a - np.eye(n)).max())
pt = np.linalg.pinv(t)
err["pinv_tall"] = float(np.abs(pt @ t - np.eye(n)).max())
uc, sc, vhc = np.linalg.svd(c)
err["svd_c128"] = float(np.abs((uc * sc) @ vhc - c).max())
err["svd_c128_unitary"] = float(np.abs(uc.conj().T @ uc - np.eye(n)).max())
wf = np.linalg.eigvalsh(f)
wd = np.linalg.eigvalsh(f.astype(np.float64))
wh, vh = np.linalg.eigh(f)
err["eigvalsh_f32"] = float(np.abs(wf - wd).max() / np.abs(wd).max())
err["eigh_f32"] = float(np.abs(f @ vh - vh * wh).max() / np.abs(wd).max())
out["n120"] = {
    "err": err,
    "complex_eigenvalues": int((np.abs(w.imag) > 0).sum()),
    "ranks": [int(rank), int(rankt)],
    "shapes": [list(qt.shape), list(rt.shape), list(pt.shape)],
    "dtypes": [str(uc.dtype), str(sc.dtype), str(vhc.dtype), str(wf.dtype), str(wh.dtype), str(vh.dtype)],
    "sorted": [bool(np.all(np.diff(sc) <= 0)), bool(np.all(np.diff(wf) >= 0))],
}
print(json.dumps(out))
`;

const LIMITS = {
  eig: 1e-12,
  qr: 1e-12,
  qr_orthogonal: 1e-12,
  qr_tall: 1e-12,
  lstsq: 1e-12,
  lstsq_normal: 1e-10,
  lstsq_residual: 1e-10,
  pinv: 1e-12,
  pinv_inverse: 1e-12,
  pinv_tall: 1e-12,
  svd_c128: 1e-12,
  svd_c128_unitary: 1e-12,
  eigvalsh_f32: 1e-5,
  eigh_f32: 1e-5,
};

export default async function (ctx) {
  const { run, write, assert } = ctx;
  await pythonUnderTest(ctx);
  await write('/tmp/numpy_linalg_large.py', SCRIPT);
  const r = await run(['python3', '/tmp/numpy_linalg_large.py'], { cwd: '/tmp' });
  assert.equal(r.status, 0, `rc=${r.status} stderr=${r.stderr}`);
  const out = JSON.parse(r.stdout.trim().split('\n').pop());
  const o = JSON.stringify(out);
  for (const n of ['26', '64', '200']) assert.deepEqual(out[n], [true, true, true, true], `n=${n}: ${o}`);
  const big = out.n120;
  const wrong = Object.entries(LIMITS)
    .filter(([k, limit]) => !(Number.isFinite(big.err[k]) && big.err[k] < limit))
    .map(([k, limit]) => `${k}: error ${big.err[k]}, limit ${limit}`);
  const rows = {
    complex_eigenvalues: [big.complex_eigenvalues > 0, true],
    ranks: [big.ranks, [120, 120]],
    shapes: [big.shapes, [[200, 120], [120, 120], [120, 200]]],
    dtypes: [big.dtypes, ['complex128', 'float64', 'complex128', 'float32', 'float32', 'float32']],
    sorted: [big.sorted, [true, true]],
  };
  for (const [k, [got, expected]] of Object.entries(rows)) {
    if (JSON.stringify(got) !== JSON.stringify(expected)) wrong.push(`${k}: ${JSON.stringify(got)}, want ${JSON.stringify(expected)}`);
  }
  assert.deepEqual(wrong, [], `120x120 eig/qr/lstsq/pinv, complex128 svd, float32 eigvalsh: ${wrong.length} row(s) wrong:\n${wrong.join('\n')}\n${o}`);
  console.log(`linalg-large: eigh, svd and eigvalsh of 26x26, 64x64 and 200x200 matrices reconstruct; at 120x120 eig, qr, lstsq and pinv (square and 200x120), complex128 svd and float32 eigvalsh/eigh agree (dgeev, dgeqrf/dorgqr, dgelsd, zgesdd, ssyevd on wasix-openblas): ${JSON.stringify(big.err)}`);
}
