import { pythonUnderTest } from '../../../scripts/browser-cert/py-import.mjs';

const PKG = '/node_modules/@ai-ecoverse/py-numpy';
const SCRIPT = String.raw`
import csv, json, os, sys
import numpy as np
import numpy.testing as npt
pkg = os.path.realpath(sys.argv[1])
site = os.path.join(pkg, "lib", "python3.15", "site-packages")
files, test_dirs, test_files = 0, [], []
for d, dirs, fs in os.walk(pkg):
    rel = os.path.relpath(d, pkg)
    parts = [] if rel == "." else rel.split(os.sep)
    if parts and parts[-1] == "tests":
        test_dirs.append(rel)
    for f in fs:
        files += 1
        if "tests" in parts:
            test_files.append(os.path.join(rel, f))
info = "numpy-" + np.__version__ + ".dist-info"
with open(os.path.join(site, info, "RECORD"), newline="") as f:
    record = sorted(row[0] for row in csv.reader(f) if row)
shipped = sorted(
    os.path.relpath(os.path.join(d, f), site)
    for top in ("numpy", info)
    for d, _, fs in os.walk(os.path.join(site, top))
    if "__pycache__" not in os.path.relpath(d, site).split(os.sep)
    for f in fs
)
npt.assert_allclose(np.linalg.solve(np.array([[3.0, 1.0], [1.0, 2.0]]), np.array([9.0, 8.0])), [2.0, 3.0])
npt.assert_array_equal(np.arange(4).reshape(2, 2).T, [[0, 2], [1, 3]])
try:
    npt.assert_array_equal(np.array([1, 2]), np.array([1, 3]))
    raised = "no exception"
except AssertionError:
    raised = "AssertionError"
print(json.dumps({
    "version": np.__version__,
    "files": files,
    "test_dirs": sorted(test_dirs),
    "test_files": len(test_files),
    "record": len(record),
    "record_tests": [r for r in record if "tests" in r.split("/")[:-1]],
    "record_only": [r for r in record if r not in set(shipped)],
    "shipped_only": [s for s in shipped if s not in set(record)],
    "testing": npt.__name__,
    "testing_raises": raised,
}))
`;

export default async function (ctx) {
  const { run, write, assert } = ctx;
  await pythonUnderTest(ctx);
  await write('/tmp/numpy_no_tests.py', SCRIPT);
  const r = await run(['python3', '/tmp/numpy_no_tests.py', PKG], { cwd: '/tmp' });
  assert.equal(r.status, 0, `rc=${r.status} stderr=${r.stderr}`);
  const out = JSON.parse(r.stdout.trim().split('\n').pop());
  const o = JSON.stringify(out);
  assert.equal(out.version, '2.5.5', o);
  assert.deepEqual(out.test_dirs, [], `no tests directory ships (homescoop#2556): ${out.test_files} files under ${out.test_dirs.length} tests directories: ${out.test_dirs.join(', ')}`);
  assert.equal(out.test_files, 0, o);
  assert.deepEqual(out.record_tests, [], `RECORD lists no file under tests/: ${out.record_tests.length} rows`);
  assert.deepEqual([out.record_only, out.shipped_only], [[], []], `RECORD lists exactly the shipped files: ${o}`);
  assert.equal(out.testing, 'numpy.testing', o);
  assert.equal(out.testing_raises, 'AssertionError', o);
  console.log(`no-tests: py-numpy ships ${out.files} files, none under a tests directory; RECORD's ${out.record} rows are exactly the shipped files; numpy.testing assert_allclose and assert_array_equal work (homescoop#2556)`);
}
