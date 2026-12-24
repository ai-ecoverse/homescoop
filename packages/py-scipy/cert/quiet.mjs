const SCRIPT = String.raw`
import numpy as np
from scipy import linalg

rng = np.random.default_rng(5)
worst = 0.0
for kind, wide in (("f", "d"), ("F", "D")):
    for shape in ((30, 4), (4, 30), (40, 30), (30, 40)):
        a, b = rng.standard_normal(shape).astype(wide), rng.standard_normal(shape[0]).astype(wide)
        if kind == "F":
            a, b = a + 1j * rng.standard_normal(shape), b + 1j * rng.standard_normal(shape[0])
        x, _, rank, _ = linalg.lstsq(a.astype(kind), b.astype(kind), lapack_driver="gelsd")
        assert x.dtype.char == kind and rank == min(shape), (kind, shape, x.dtype, rank)
        want = linalg.lstsq(a, b, lapack_driver="gelsd")[0]
        worst = max(worst, float(abs(x - want).max() / abs(want).max()))
assert worst < 1e-3, worst
print("8 solved")
`;

export default async function (ctx) {
  const { run, assert } = ctx;
  const r = await run(['python3', '-c', SCRIPT], { cwd: '/tmp' });
  assert.equal(r.status, 0, `rc=${r.status} stdout=${r.stdout} stderr=${r.stderr}`);
  const lines = `${r.stdout}\n${r.stderr}`.split('\n').filter(Boolean);
  assert.ok(lines.includes('8 solved'), lines.join('\n'));
  const extra = [...new Set(lines.filter((l) => l !== '8 solved'))];
  assert.ok(extra.length === 0, `scipy.linalg.lstsq prints nothing; got ${JSON.stringify(extra)}`);
  console.log('linalg.lstsq of float32 and complex64 data, over- and underdetermined, agrees with double precision and prints nothing');
}
