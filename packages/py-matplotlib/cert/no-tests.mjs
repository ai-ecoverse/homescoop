const CHECK = String.raw`
import importlib.metadata, importlib.util, json, os
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import matplotlib.testing.decorators
from matplotlib.testing.compare import compare_images
import mpl_toolkits.axes_grid1, mpl_toolkits.axisartist, mpl_toolkits.mplot3d
site = os.path.dirname(os.path.dirname(matplotlib.__file__))
suites = ["matplotlib.tests", "mpl_toolkits.axes_grid1.tests", "mpl_toolkits.axisartist.tests", "mpl_toolkits.mplot3d.tests"]
found = [m for m in suites if importlib.util.find_spec(m) is not None]
dirs = sorted(os.path.relpath(os.path.join(d, n), site) for top in ("matplotlib", "mpl_toolkits") for d, ns, _ in os.walk(os.path.join(site, top)) for n in ns if n == "tests")
dist = importlib.metadata.distribution("matplotlib")
rows = [str(f) for f in dist.files or []]
test_rows = [r for r in rows if "tests" in r.split("/")[:-1]]
missing = [str(f) for f in dist.files or [] if not f.locate().exists()]
for name in ("a", "b"):
    fig, ax = plt.subplots(figsize=(2, 2), dpi=50)
    ax.plot([0, 1, 2], [0, 1, 4])
    fig.savefig("/tmp/no_tests_%s.png" % name)
    plt.close(fig)
same = compare_images("/tmp/no_tests_a.png", "/tmp/no_tests_b.png", tol=0)
print(json.dumps({"version": dist.version, "found": found, "dirs": dirs, "rows": len(rows), "test_rows": len(test_rows), "sample": test_rows[:5], "missing": missing[:5], "same": same}))
`;

export default async function (ctx) {
  const { run, write, assert } = ctx;
  await write('/tmp/no_tests_check.py', CHECK);
  const r = await run(['python3', '/tmp/no_tests_check.py'], { cwd: '/tmp' });
  assert.equal(r.status, 0, `no_tests_check.py: rc=${r.status}\n${r.stdout}\n${r.stderr}`);
  const o = JSON.parse(r.stdout.trim().split('\n').pop());
  const j = JSON.stringify(o);
  assert.equal(o.version, '3.11.2', j);
  assert.deepEqual(o.found, [], `test suites importlib can find: ${j}`);
  assert.deepEqual(o.dirs, [], `tests directories under site-packages: ${j}`);
  assert.equal(o.test_rows, 0, `RECORD rows under a tests/ directory: ${j}`);
  assert.deepEqual(o.missing, [], `RECORD rows naming a file that isn't there: ${j}`);
  assert.ok(o.rows > 400, `RECORD rows: ${j}`);
  assert.equal(o.same, null, `compare_images of two saves of one figure: ${j}`);
  console.log(`no-tests (#2556): matplotlib ${o.version}, no matplotlib.tests or mpl_toolkits.{axes_grid1,axisartist,mplot3d}.tests and no tests directory under site-packages; all ${o.rows} RECORD rows name a shipped file, none under tests/; matplotlib.testing.decorators imports and compare_images finds two saves of one figure equal`);
}
