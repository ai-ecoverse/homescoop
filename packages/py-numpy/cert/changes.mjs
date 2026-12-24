const SCRIPT = String.raw`
import json, warnings
import numpy as np
warnings.simplefilter("ignore")
a = np.array([[1.0, 2.0], [np.nan, np.nan]], np.float32)
out = {"version": np.__version__,
       "nanquantile": [str(np.nanquantile(x, np.array([0.3]), axis=1).dtype) for x in (a, a[::-1])]}
try:
    out["structured"] = str(np.zeros(2, "i4,i4").astype(np.dtypes.StringDType()).dtype)
except TypeError:
    out["structured"] = "TypeError"
print(json.dumps(out))
`;

export default async function (ctx) {
  const { run, assert, installed } = ctx;
  const { upstream } = installed[0].homescoop;
  const r = await run(['python3', '-c', SCRIPT], { cwd: '/tmp' });
  assert.equal(r.status, 0, `rc=${r.status} stderr=${r.stderr}`);
  const out = JSON.parse(r.stdout.trim());
  assert.deepEqual(out, { version: upstream, nanquantile: ['float64', 'float64'], structured: 'TypeError' }, `nanquantile and the StringDType cast: ${JSON.stringify(out)}`);
  console.log(`numpy ${upstream}: nanquantile gives float64 wherever the all-NaN row is, and a structured dtype doesn't cast to StringDType`);
}
