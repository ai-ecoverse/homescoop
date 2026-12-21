import { pythonUnderTest } from '../../../scripts/browser-cert/py-import.mjs';

const PKG = '/node_modules/@ai-ecoverse/py-numpy';
const USER = 'np';
const ADDM_SHA256 = 'fcb1288424ecbe7bef59ca4b9e698197a54e92abbd44e5baf54ab5665837af65';

const SCRIPT = String.raw`
import json, os
import numpy as np
home = os.path.expanduser("~")
out = {"uid": os.getuid(), "home": home}
a = np.arange(12, dtype=np.float64).reshape(3, 4) / 7
paths = {k: os.path.join(home, n) for k, n in (("npy", "a.npy"), ("npz", "z.npz"), ("txt", "t.txt"), ("memmap", "m.dat"))}
np.save(paths["npy"], a)
b = np.load(paths["npy"])
out["npy"] = [bool(np.array_equal(a, b)), str(b.dtype), list(b.shape)]
np.savez_compressed(paths["npz"], a=a, i=np.arange(5, dtype=np.int64))
with np.load(paths["npz"]) as f:
    out["npz"] = [sorted(f.files), bool(np.array_equal(f["a"], a)), f["i"].tolist()]
np.savetxt(paths["txt"], a, fmt="%.17g")
out["txt"] = bool(np.array_equal(np.loadtxt(paths["txt"]), a))
mm = np.memmap(paths["memmap"], dtype=np.float64, mode="w+", shape=(1000,))
mm[:] = np.arange(1000) * 0.5
mm.flush()
del mm
out["memmap_size"] = os.path.getsize(paths["memmap"])
ro = np.memmap(paths["memmap"], dtype=np.float64, mode="r", shape=(1000,))
out["memmap_read"] = [float(ro[0]), float(ro[999]), float(ro.sum())]
del ro
rw = np.memmap(paths["memmap"], dtype=np.float64, mode="r+", shape=(1000,))
rw[10] = -1.0
rw.flush()
del rw
out["memmap_update"] = np.fromfile(paths["memmap"], dtype=np.float64)[8:12].tolist()
out["owned"] = sorted(k for k, p in paths.items() if os.stat(p).st_uid == os.getuid())
out["randomstate"] = np.random.RandomState(42).randint(0, 1000, 3).tolist()
np.random.seed(42)
out["seeded"] = np.random.randint(0, 1000, 3).tolist()
m = np.random.RandomState(0).standard_normal((6, 6))
q, r = np.linalg.qr(m)
u, s, vt = np.linalg.svd(m)
w, v = np.linalg.eig(m)
out["residuals"] = {
    "qr": float(np.abs(q @ r - m).max()),
    "qr_orthogonal": float(np.abs(q.T @ q - np.eye(6)).max()),
    "svd": float(np.abs((u * s) @ vt - m).max()),
    "eig": float(np.abs(m @ v - v * w).max()),
}
with open(os.path.join(home, "x.f90"), "w") as f:
    f.write("subroutine add(a, b, c)\n  real(8), intent(in) :: a, b\n  real(8), intent(out) :: c\n  c = a + b\nend subroutine add\n")
print(json.dumps(out))
`;

const FILES = String.raw`
import hashlib, json, os, sys
home = os.path.expanduser("~")
info = {}
for n in sorted(n for n in os.listdir(home) if n.startswith("addm")):
    p = os.path.join(home, n)
    data = open(p, "rb").read()
    info[n] = {"size": len(data), "sha256": hashlib.sha256(data).hexdigest(), "own": os.stat(p).st_uid == os.getuid(), "init": b"PyInit_addm" in data, "wrapper": b"f2py_rout_addm_add" in data}
d = sys.argv[1]
pc = sorted(os.listdir(d)) if d and os.path.isdir(d) else None
version = [l for l in open(os.path.join(d, "numpy.pc")).read().splitlines() if l.startswith("Version:")] if pc and "numpy.pc" in pc else None
print(json.dumps({"files": info, "pkgconfigdir": os.path.realpath(d) if d else None, "pc": pc, "pc_version": version}))
`;

export default async function (ctx) {
  const { run, write, assert } = ctx;
  assert.equal(typeof ctx.addUser, 'function', 'the harness has addUser (users enforce)');
  const python = await pythonUnderTest(ctx);
  await write('/tmp/numpy_workflow.py', SCRIPT);
  await write('/tmp/numpy_workflow_files.py', FILES);
  const added = await ctx.addUser({ name: USER });
  const name = added?.name ?? USER;
  const as = { user: name, cwd: `/home/${name}` };
  const r = await run(['python3', '/tmp/numpy_workflow.py'], as);
  assert.equal(r.status, 0, `rc=${r.status} stderr=${r.stderr}`);
  const out = JSON.parse(r.stdout.trim().split('\n').pop());
  const f2py = await run(['f2py', 'x.f90', '-m', 'addm'], { ...as, env: { SOURCE_DATE_EPOCH: '0' } });
  const pcdir = await run(['numpy-config', '--pkgconfigdir'], as);
  const files = await run(['python3', '/tmp/numpy_workflow_files.py', pcdir.status === 0 ? pcdir.stdout.trim() : ''], as);
  assert.equal(files.status, 0, `rc=${files.status} stderr=${files.stderr}`);
  const got = JSON.parse(files.stdout.trim().split('\n').pop());
  const mod = await run(['python3', '-m', 'numpy.f2py', '-v'], as);
  const c = got.files['addmmodule.c'] ?? {};
  const w = got.files['addm-f2pywrappers.f'] ?? {};
  const rows = {
    'runs as the added user, not root': [out.uid !== 0, true],
    home: [out.home, `/home/${name}`],
    'np.save/np.load in ~': [out.npy, [true, 'float64', [3, 4]]],
    'np.savez_compressed/np.load in ~': [out.npz, [['a', 'i'], true, [0, 1, 2, 3, 4]]],
    'np.savetxt/np.loadtxt in ~': [out.txt, true],
    'np.memmap w+ writes 1000 float64 to ~/m.dat': [out.memmap_size, 8000],
    'np.memmap r reads what w+ wrote': [out.memmap_read, [0, 499.5, 249750]],
    'np.memmap r+ writes through to the file': [out.memmap_update, [4, 4.5, -1, 5.5]],
    'the files in ~ belong to the user': [out.owned, ['memmap', 'npy', 'npz', 'txt']],
    'RandomState(42).randint(0, 1000, 3)': [out.randomstate, [102, 435, 860]],
    'np.random.seed(42); np.random.randint(0, 1000, 3)': [out.seeded, [102, 435, 860]],
    ...Object.fromEntries(Object.entries(out.residuals).map(([k, v]) => [`${k} residual < 1e-12 (${v})`, [Number.isFinite(v) && v < 1e-12, true]])),
    'f2py x.f90 -m addm exits 0': [f2py.status, 0],
    'f2py says it wrote ./addmmodule.c': [f2py.stdout.includes('Wrote C/API module "addm" to file "./addmmodule.c"'), true],
    'f2py writes addmmodule.c and an empty addm-f2pywrappers.f in ~, as on Linux': [Object.keys(got.files), ['addm-f2pywrappers.f', 'addmmodule.c']],
    'addmmodule.c belongs to the user and defines PyInit_addm and f2py_rout_addm_add': [[c.own, c.init, c.wrapper], [true, true, true]],
    "addmmodule.c is Linux numpy 2.5.4's, byte for byte (SOURCE_DATE_EPOCH=0)": [c.sha256, ADDM_SHA256],
    'addm-f2pywrappers.f is empty and belongs to the user': [[w.size, w.own], [0, true]],
    'numpy-config --pkgconfigdir exits 0': [pcdir.status, 0],
    "numpy-config --pkgconfigdir names this package's pkgconfig directory": [got.pkgconfigdir, `${PKG}/lib/python3.15/site-packages/numpy/_core/lib/pkgconfig`],
    'it lists numpy.pc': [got.pc, ['numpy.pc']],
    'numpy.pc is 2.5.4': [got.pc_version, ['Version: 2.5.4']],
    'python3 -m numpy.f2py -v': [[mod.status, mod.stdout.trim()], [0, '2.5.4']],
  };
  const wrong = Object.entries(rows)
    .filter(([, [actual, expected]]) => JSON.stringify(actual) !== JSON.stringify(expected))
    .map(([k, [actual, expected]]) => `${k}: ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
  assert.deepEqual(wrong, [], `numpy as ${name}: ${wrong.length} of ${Object.keys(rows).length} rows wrong:\n${wrong.join('\n')}\nf2py: ${f2py.stdout}${f2py.stderr}\nnumpy-config: ${pcdir.stdout}${pcdir.stderr}`);
  console.log(`workflow as uid ${out.uid} on wasix-python ${python}: np.save/np.load, savez_compressed, savetxt/loadtxt and a memmap (w+, r, r+) in ${out.home}, owned by the user; RandomState(42).randint(0, 1000, 3) ${JSON.stringify(out.randomstate)}; QR/SVD/eig residuals ${JSON.stringify(out.residuals)}; f2py x.f90 -m addm writes Linux's addmmodule.c (${c.size} bytes); numpy-config --pkgconfigdir lists numpy.pc; python3 -m numpy.f2py -v ${mod.stdout.trim()}`);
}
