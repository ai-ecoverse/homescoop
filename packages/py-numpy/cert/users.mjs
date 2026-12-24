import calculations from '../../py-scipy/cert/calculations.mjs';
import { satisfies } from '../../../scripts/cert-kernel-floor.mjs';

const USERS = ['py-contourpy', 'py-matplotlib', 'py-pandas', 'py-scipy'];

const SCRIPT = String.raw`
import io, json
import contourpy
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
g = np.linspace(-1, 1, 41)
x, y = np.meshgrid(g, g)
lines = contourpy.contour_generator(x, y, x * x + y * y).lines(0.25)
radius = np.hypot(lines[0][:, 0], lines[0][:, 1])
df = pd.DataFrame({"k": np.arange(6) % 2, "v": np.arange(6.0)})
back = pd.read_csv(io.StringIO(df.to_csv(index=False)))
fig, ax = plt.subplots()
ax.contourf(x, y, np.sin(3 * x) * y)
df.plot(ax=ax)
png = io.BytesIO()
fig.savefig(png)
print(json.dumps({
    "numpy": np.__version__,
    "contour": [len(lines), bool(abs(radius - 0.5).max() < 1e-2)],
    "pandas": [df.groupby("k")["v"].mean().tolist(), bool(back["v"].equals(df["v"]))],
    "png": png.getvalue()[:8].hex(),
}))
`;

export default async function (ctx) {
  const { run, read, assert, installed } = ctx;
  const numpy = installed[0];
  for (const name of USERS) {
    const user = JSON.parse(await read(`/node_modules/@ai-ecoverse/${name}/package.json`));
    assert.ok(satisfies(numpy.version, user.dependencies['@ai-ecoverse/py-numpy']), `${user.name}@${user.version} takes this numpy, ${numpy.version}`);
  }
  await calculations(ctx);
  const r = await run(['python3', '-c', SCRIPT], { cwd: '/tmp' });
  assert.equal(r.status, 0, `rc=${r.status} stderr=${r.stderr}`);
  const out = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.deepEqual(out, { numpy: numpy.homescoop.upstream, contour: [1, true], pandas: [[2, 3], true], png: '89504e470d0a1a0a' }, r.stdout);
  console.log(`numpy ${out.numpy} under scipy (40 calculations), contourpy, pandas and matplotlib`);
}
