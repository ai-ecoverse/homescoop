const PROBE = String.raw`
import _imp, importlib, inspect, json, os, sys, sysconfig, zipfile
v = "%d.%d" % sys.version_info[:2]
base = sys.base_prefix.rstrip("/")
lib = f"{base}/lib/python{v}"
zpath = f"{base}/lib/python{v.replace('.', '')}.zip"
if not os.path.isfile(zpath):
    print(json.dumps({"base": base, "missing": zpath, "stdlib_py": sum(f.endswith(".py") for d, ds, fs in os.walk(lib) if "/site-packages" not in d[len(lib):] + "/" for f in fs)}))
    raise SystemExit(0)
z = zipfile.ZipFile(zpath)
names = set(z.namelist())
infos = z.infolist()
py = sorted(n for n in names if n.endswith(".py"))
out = {
    "base": base,
    "zip": zpath,
    "path": sys.path,
    "stdlib": sysconfig.get_path("stdlib"),
    "entries": len(names),
    "py": len(py),
    "not_stored": sorted(i.filename for i in infos if i.compress_type != zipfile.ZIP_STORED)[:5],
    "py_without_pyc": [n for n in py if n + "c" not in names][:5],
    "pycache": sorted(n for n in names if "__pycache__/" in n)[:5],
}
origin = {}
for name in ("json", "email.message", "http.client", "asyncio", "encodings", "sitecustomize", "_slicc_site", "_slicc_pip", sysconfig._get_sysconfigdata_name(), "profiling.sampling", "pydoc_data.topics"):
    m = importlib.import_module(name)
    origin[name] = m.__spec__.origin
out["origin"] = origin
disk = {}
for name in ("venv", "ensurepip"):
    m = importlib.import_module(name)
    disk[name] = {"file": m.__file__, "in_zip": sorted(n for n in names if n.split("/", 1)[0] == name)[:3]}
for f in ("build-details.json", "LICENSE.txt"):
    disk[f] = {"file": os.path.join(sysconfig.get_path("stdlib"), f) if os.path.isfile(os.path.join(sysconfig.get_path("stdlib"), f)) else None, "in_zip": [f] if f in names else []}
disk["lib-dynload"] = {"file": sorted(os.listdir(f"{lib}/lib-dynload")) if os.path.isdir(f"{lib}/lib-dynload") else None, "in_zip": sorted(n for n in names if n.startswith("lib-dynload/"))}
out["disk"] = disk
try:
    with open(os.path.join(sysconfig.get_path("stdlib"), "build-details.json")) as fh:
        out["build_details"] = json.load(fh)["language"]["version_info"]
except OSError as e:
    out["build_details"] = repr(e)
license._Printer__setup()
out["license"] = license._Printer__lines[0]
frozen = {}
for name in _imp._frozen_module_names():
    if name.startswith("__"):
        continue
    _, ispkg, orig = _imp.find_frozen(name)
    if not orig:
        continue
    m = importlib.import_module(name)
    rel = orig.replace(".", "/") + ("/__init__.py" if ispkg else ".py")
    want = f"{lib}/{rel}"
    same = os.path.isfile(want) and rel in names and open(want, "rb").read() == z.read(rel)
    frozen[name] = {"orig": orig, "origin": m.__spec__.origin, "file": getattr(m, "__file__", None), "want": want, "zipped": f"{zpath}/{rel}c", "same_as_zip": same}
out["frozen"] = frozen
try:
    out["getsource_os_makedirs"] = inspect.getsource(os.makedirs).splitlines()[0]
except OSError as e:
    out["getsource_os_makedirs"] = repr(e)
on_disk = []
for d, ds, fs in os.walk(lib):
    ds[:] = [x for x in ds if not (d == lib and x == "site-packages")]
    on_disk += [os.path.relpath(os.path.join(d, f), lib) for f in fs]
out["on_disk"] = sorted(on_disk)
print(json.dumps(out))
`;

const FROZEN_OFF = String.raw`
import importlib.util, json, os, sys
print(json.dumps({"os": os.__spec__.origin, "util": importlib.util.__spec__.origin}))
`;

export default async function (ctx) {
  const { run, read, assert, npmName } = ctx;
  const manifest = JSON.parse(await read(`/node_modules/${npmName}/package.json`));
  const v = manifest.slicc.python.version;
  const vn = v.replace('.', '');
  const sh = (c) => run(['bash', '-c', `set -e\n${c}`], { cwd: '/tmp' });
  const r = await run(['python3', '-c', PROBE], { cwd: '/tmp' });
  assert.equal(r.status, 0, `the probe: rc=${r.status}\n${r.stdout}${r.stderr}`);
  const o = JSON.parse(r.stdout);
  const zip = `${o.base}/lib/python${vn}.zip`;
  const lib = `${o.base}/lib/python${v}`;
  assert.equal(o.missing, undefined, `${manifest.name}@${manifest.version} has no lib/python${vn}.zip; its standard library is ${o.stdlib_py} .py files in lib/python${v} (homescoop#2557)`);

  assert.equal(o.zip, zip);
  assert.ok(o.path.indexOf(zip) >= 0 && o.path.indexOf(zip) < o.path.indexOf(lib), `sys.path has lib/python${vn}.zip before lib/python${v}: ${JSON.stringify(o.path)}`);
  assert.equal(o.stdlib, lib, `sysconfig's stdlib is still lib/python${v}`);
  assert.ok(o.py > 600, `the zip has the standard library's modules: ${o.py} .py of ${o.entries} entries`);
  assert.deepEqual(o.not_stored, [], 'every entry of the zip is stored, not deflated');
  assert.deepEqual(o.py_without_pyc, [], 'every .py in the zip has its .pyc beside it');
  assert.deepEqual(o.pycache, [], 'the zip has no __pycache__ (zipimport never reads it)');
  for (const [name, origin] of Object.entries(o.origin)) assert.ok(origin.startsWith(`${zip}/`), `${name} is imported from the zip: ${origin}`);

  for (const name of ['venv', 'ensurepip']) {
    assert.equal(o.disk[name].file, `${lib}/${name}/__init__.py`, `${name} is imported from lib/python${v}/${name}/ on disk: ${JSON.stringify(o.disk[name])}`);
    assert.deepEqual(o.disk[name].in_zip, [], `${name}/ is not in the zip, where it would shadow the disk copy (venv: no bin/activate; ensurepip: "pip tmpXXXXpip"): ${JSON.stringify(o.disk[name])}`);
  }
  for (const f of ['build-details.json', 'LICENSE.txt']) {
    assert.equal(o.disk[f].file, `${lib}/${f}`, `${f} is on disk in lib/python${v}: ${JSON.stringify(o.disk[f])}`);
    assert.deepEqual(o.disk[f].in_zip, [], `${f} is not in the zip: ${JSON.stringify(o.disk[f])}`);
  }
  assert.deepEqual(o.disk['lib-dynload'].file, ['README.txt'], `lib/python${v}/lib-dynload/ is on disk: ${JSON.stringify(o.disk['lib-dynload'])}`);
  assert.deepEqual(o.disk['lib-dynload'].in_zip, [], 'lib-dynload/ is not in the zip');
  assert.equal(o.build_details.micro, Number(manifest.homescoop.upstream.split('.')[2]), `build-details.json read by path: ${JSON.stringify(o.build_details)}`);
  assert.equal(o.license, 'A. HISTORY OF THE SOFTWARE', `license() reads lib/python${v}/LICENSE.txt: ${o.license}`);

  const frozen = Object.entries(o.frozen);
  assert.ok(['os', 'site', 'codecs', 'io', 'linecache', 'importlib.util'].every((n) => o.frozen[n]), `the frozen modules include os, site, codecs, io, linecache, importlib.util: ${Object.keys(o.frozen).join(', ')}`);
  for (const [name, f] of frozen) {
    assert.equal(f.origin, 'frozen', `${name} is frozen: ${JSON.stringify(f)}`);
    assert.equal(f.same_as_zip, true, `${name}'s source is on disk at ${f.want}, the same as the zip's: ${JSON.stringify(f)}`);
    if (f.orig.startsWith('importlib._bootstrap')) assert.equal(f.file, f.zipped, `${name}.__file__ is set by importlib/__init__.py from its own __file__, in the zip: ${JSON.stringify(f)}`);
    else assert.equal(f.file, f.want, `${name}.__file__ is its source on disk: ${JSON.stringify(f)}`);
  }
  assert.equal(o.getsource_os_makedirs, 'def makedirs(name, mode=0o777, exist_ok=False, *, parent_mode=None):', 'inspect.getsource of a frozen module reads its source on disk');

  const want = [
    'LICENSE.txt',
    'build-details.json',
    'lib-dynload/README.txt',
    ...frozen.map(([, f]) => f.want.slice(lib.length + 1)),
  ];
  const other = o.on_disk.filter((f) => !want.includes(f) && !/^(venv|ensurepip)\//.test(f));
  assert.deepEqual(other, [], `lib/python${v} outside site-packages, venv/ and ensurepip/ holds only the frozen modules' sources, build-details.json, LICENSE.txt and lib-dynload/README.txt`);
  assert.deepEqual(want.filter((f) => !o.on_disk.includes(f)), [], 'and all of them');

  const off = await run(['python3', '-X', 'frozen_modules=off', '-c', FROZEN_OFF], { cwd: '/tmp' });
  assert.equal(off.status, 0, `-X frozen_modules=off: ${off.stdout}${off.stderr}`);
  const fo = JSON.parse(off.stdout);
  assert.ok(fo.os.startsWith(`${zip}/`) && fo.util.startsWith(`${zip}/`), `-X frozen_modules=off imports os and importlib.util from the zip: ${off.stdout}`);

  const pass = await run(['python3', '-c', 'pass'], { cwd: '/tmp' });
  assert.equal(pass.status, 0);
  assert.equal(pass.stderr, '', `python3 starts without a getpath warning: ${pass.stderr}`);

  const pipv = (await sh(`python3 -c 'import importlib.metadata as m; print(m.version("pip"))'`)).stdout.trim();
  const ep = await sh('python3 -m ensurepip --version');
  assert.equal(ep.stdout.trim(), `pip ${pipv}`, `ensurepip reads its bundled wheel from disk: ${ep.stdout}${ep.stderr}`);
  const venv = await sh('rm -rf /tmp/vz && python3 -m venv /tmp/vz && ls /tmp/vz/bin && /tmp/vz/bin/python -m pip --version');
  assert.equal(venv.status, 0, `python3 -m venv with pip: ${venv.stdout}${venv.stderr}`);
  assert.match(venv.stdout, /^activate$/m, `the venv has bin/activate (venv/scripts on disk): ${venv.stdout}`);
  assert.match(venv.stdout, new RegExp(`^pip ${pipv.replace(/\./g, '\\.')} from /tmp/vz/lib/python${v.replace('.', '\\.')}/site-packages/pip `, 'm'), venv.stdout);
  console.log(`stdlib-zip: ${o.entries} entries in lib/python${vn}.zip (${o.py} .py, each with its .pyc; stored), before lib/python${v} on sys.path; venv, ensurepip, build-details.json, LICENSE.txt and lib-dynload/ on disk and not in the zip; the ${frozen.length} frozen modules' sources on disk (${frozen.map(([n]) => n).join(', ')}); -X frozen_modules=off imports from the zip; python -m venv with pip ${pipv} works`);
}
