import { createHash } from 'node:crypto';

const UPGRADE = ['pip-26.3.1-py3-none-any.whl', '5a08f47025d7d2502ca1434017098ba9ad26ab253cbfde8065aa4accc0d22afb',
  'https://files.pythonhosted.org/packages/81/58/267b69da183283de67d6f1567dca30b7725f556a5a96451a096e426097e4/pip-26.3.1-py3-none-any.whl'];

const WHEEL = String.raw`
import base64, hashlib, sys, zipfile
files = {"hs_demo/__init__.py": b"VALUE = 42\n", "hs_demo-1.0.dist-info/METADATA": b"Metadata-Version: 2.1\nName: hs-demo\nVersion: 1.0\n", "hs_demo-1.0.dist-info/WHEEL": b"Wheel-Version: 1.0\nGenerator: homescoop\nRoot-Is-Purelib: true\nTag: py3-none-any\n"}
rec = [f"{n},sha256={base64.urlsafe_b64encode(hashlib.sha256(b).digest()).rstrip(b'=').decode()},{len(b)}" for n, b in files.items()] + ["hs_demo-1.0.dist-info/RECORD,,"]
files["hs_demo-1.0.dist-info/RECORD"] = ("\n".join(rec) + "\n").encode()
with zipfile.ZipFile(sys.argv[1], "w") as z:
    for n, b in files.items():
        z.writestr(zipfile.ZipInfo(n, (2026, 1, 1, 0, 0, 0)), b)
`;

const LAYOUT = String.raw`
import ensurepip, importlib.metadata as md, json, os, sys, sysconfig, zipfile
site = sysconfig.get_path("purelib")
v = ensurepip._PIP_VERSION
zpath = os.path.join(site, f"pip-{v}.zip")
out = {"site": site, "version": v, "zip": zpath, "listing": sorted(os.listdir(site)), "path": sys.path}
if os.path.isfile(zpath):
    z = zipfile.ZipFile(zpath)
    names = set(z.namelist())
    out["not_stored"] = sorted(i.filename for i in z.infolist() if i.compress_type != zipfile.ZIP_STORED)[:5]
    out["py"] = sum(n.endswith(".py") for n in names)
    out["py_without_pyc"] = sorted(n for n in names if n.endswith(".py") and n + "c" not in names)[:5]
    out["tops"] = sorted({n.split("/", 1)[0] for n in names})
with open(os.path.join(site, "pip.pth")) if os.path.isfile(os.path.join(site, "pip.pth")) else open(os.devnull) as fh:
    out["pth"] = fh.read()
import pip
out["pip_file"] = pip.__file__
out["dist"] = str(md.distribution("pip")._path)
out["dist_version"] = md.version("pip")
print(json.dumps(out))
`;

const BOOTSTRAP = String.raw`
import ensurepip, json
ensurepip._run_pip = lambda args, paths=None: print(json.dumps({"args": args, "paths": paths})) or 0
ensurepip._bootstrap(upgrade=True, default_pip=True)
`;

const CERTIFI = String.raw`
import os, tempfile
from pip._vendor import certifi
p = certifi.where()
print(p, os.path.isfile(p), os.path.dirname(p) == tempfile.gettempdir())
`;

const TAGS = String.raw`
import json, sysconfig
from email.parser import Parser
from pip._internal.metadata import get_default_environment
from pip._internal.utils.compatibility_tags import get_supported
from pip._vendor.packaging.tags import parse_tag
supported = get_supported()
names = {str(t) for t in supported}
dists = {}
for d in get_default_environment().iter_installed_distributions():
    try:
        text = d.read_text("WHEEL")
    except FileNotFoundError:
        continue
    tags = sorted({str(t) for line in Parser().parsestr(text).get_all("Tag", []) for t in parse_tag(line)})
    dists[d.raw_name] = [str(d.version), tags, bool(names.intersection(tags))]
print(json.dumps({"platform": sysconfig.get_platform(), "platforms": sorted({t.platform for t in supported}), "dists": dists}))
`;

const TAGGED = String.raw`
import base64, hashlib, sys, zipfile
tag = sys.argv[2]
files = {"hs_tagged/__init__.py": b"VALUE = 7\n", "hs_tagged-1.0.dist-info/METADATA": b"Metadata-Version: 2.1\nName: hs_tagged\nVersion: 1.0\n", "hs_tagged-1.0.dist-info/WHEEL": f"Wheel-Version: 1.0\nGenerator: homescoop\nRoot-Is-Purelib: false\nTag: {tag}\n".encode()}
rec = [f"{n},sha256={base64.urlsafe_b64encode(hashlib.sha256(b).digest()).rstrip(b'=').decode()},{len(b)}" for n, b in files.items()] + ["hs_tagged-1.0.dist-info/RECORD,,"]
files["hs_tagged-1.0.dist-info/RECORD"] = ("\n".join(rec) + "\n").encode()
with zipfile.ZipFile(sys.argv[1], "w") as z:
    for n, b in files.items():
        z.writestr(zipfile.ZipInfo(n, (2026, 1, 1, 0, 0, 0)), b)
`;

export default async function (ctx) {
  const { run, write, read, readBytes, page, assert, npmName } = ctx;
  const manifest = JSON.parse(await read(`/node_modules/${npmName}/package.json`));
  const PYV = manifest.slicc.python.version;
  const env = { PIP_DISABLE_PIP_VERSION_CHECK: '1' };
  const sh = (c, extra = {}) => run(['bash', '-c', c], { cwd: '/home', env: { ...env, ...extra } });
  const ok = async (c, extra) => {
    const r = await sh(c, extra);
    assert.equal(r.status, 0, `${c}: rc=${r.status}\nstdout=${r.stdout}\nstderr=${r.stderr}`);
    return r;
  };

  const lr = await run(['python3', '-c', LAYOUT], { cwd: '/tmp' });
  assert.equal(lr.status, 0, `the layout probe: ${lr.stdout}${lr.stderr}`);
  const o = JSON.parse(lr.stdout);
  const show = JSON.stringify(o);
  const V = o.version;
  const Vre = V.replace(/\./g, '\\.');
  const zip = o.zip;
  assert.deepEqual(o.listing, ['README.txt', `pip-${V}.zip`, 'pip.pth', 'slicc-executable.pth'], `${manifest.name}@${manifest.version}: site-packages holds pip as pip-${V}.zip, not unpacked (homescoop#2557): ${show}`);
  assert.equal(o.pth, `pip-${V}.zip\n`, `pip.pth names the zip: ${show}`);
  assert.equal(o.path.indexOf(zip), o.path.indexOf(o.site) + 1, `the zip is on sys.path right after site-packages: ${show}`);
  assert.deepEqual(o.tops, ['pip', `pip-${V}.dist-info`], `the zip holds pip and its dist-info: ${show}`);
  assert.deepEqual(o.not_stored, [], 'every entry is stored');
  assert.ok(o.py > 400, `the zip has pip's modules: ${o.py} .py`);
  assert.deepEqual(o.py_without_pyc, [], 'every .py in the zip has its .pyc beside it');
  assert.equal(o.pip_file, `${zip}/pip/__init__.pyc`, `pip imports from the zip: ${show}`);
  assert.equal(o.dist, `${zip}/pip-${V}.dist-info/`, `importlib.metadata finds pip's dist-info in the zip: ${show}`);
  assert.equal(o.dist_version, V, `pip is ensurepip's bundled ${V}: ${show}`);

  const from = new RegExp(`^pip ${Vre} from ${zip.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/pip \\(python ${PYV.replace('.', '\\.')}\\)$`, 'm');
  for (const c of ['pip --version', 'pip3 --version', 'python3 -m pip --version', 'python -m pip --version']) {
    const r = await ok(c);
    assert.match(r.stdout, from, `${c}: ${r.stdout}`);
  }
  assert.match((await ok('pip list')).stdout, new RegExp(`^pip\\s+${Vre}$`, 'm'), 'pip list shows the base pip');
  assert.match((await ok('pip show pip')).stdout, new RegExp(`^Location: ${zip.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'), 'pip show pip: its location is the zip');
  const chk = await sh('pip check');
  const lines = chk.stdout.trim().split('\n').filter(Boolean);
  const unsupported = lines.filter((l) => / is not supported on this platform$/.test(l));
  const tr = await run(['python3', '-c', TAGS], { cwd: '/home', env });
  assert.equal(tr.status, 0, `the tag probe: ${tr.stdout}${tr.stderr}`);
  const tags = JSON.parse(tr.stdout);
  const tagShow = JSON.stringify(tags);
  assert.equal(tags.platform, 'wasi-0.0.0-wasm32', `sysconfig.get_platform() is the libc uname's wasi-0.0.0-wasm32, which wasi-uv's platform patch reads too (homescoop#2592): ${tagShow}`);
  assert.deepEqual(tags.platforms, ['any', 'wasi_0_0_0_wasm32'], `upstream pip and packaging have no WASI platform, so the generic one is sysconfig.get_platform() normalised; no wasix_wasm32 (homescoop#2592): ${tagShow}`);
  const off = Object.entries(tags.dists).filter(([, [, , fits]]) => !fits);
  const want = off.map(([name, [v]]) => `${name} ${v} is not supported on this platform`).sort();
  assert.ok(off.every(([, [, t]]) => t.length > 0 && t.every((x) => x.endsWith('-wasix_wasm32'))), `every distribution pip check calls unsupported is a py-* whose WHEEL tags only name wasix_wasm32, a tag no installer computes for this python; the py-* builds fix their WHEEL tags (homescoop#2592): ${tagShow}`);
  assert.deepEqual(unsupported.sort(), want, `pip check reports exactly the distributions whose WHEEL tags miss pip's tags for this python, the py-* side-module packages discovery put on sys.path (homescoop#2592): rc=${chk.status}\n${chk.stdout}${chk.stderr}\n${tagShow}`);
  assert.ok(chk.status === 0 ? lines.join('\n') === 'No broken requirements found.' && want.length === 0 : chk.status === 1 && unsupported.length === lines.length, `pip check finds no broken requirements; its only complaint is homescoop#2592's wheel tags: rc=${chk.status}\n${chk.stdout}${chk.stderr}`);
  assert.ok(!unsupported.some((l) => /^pip /.test(l)), `pip itself is fine: ${chk.stdout}`);
  await ok('rm -rf /home/tagw && mkdir -p /home/tagw');
  for (const tag of ['cp315-cp315-wasix_wasm32', 'cp315-cp315-wasi_0_0_0_wasm32']) {
    const tw = await run(['python3', '-c', TAGGED, `/home/tagw/hs_tagged-1.0-${tag}.whl`, tag], { cwd: '/home' });
    assert.equal(tw.status, 0, `the ${tag} wheel: ${tw.stderr}`);
  }
  const wasix = await sh('pip install --user --no-deps --no-index /home/tagw/hs_tagged-1.0-cp315-cp315-wasix_wasm32.whl');
  assert.notEqual(wasix.status, 0, `pip refuses a local wheel tagged cp315-cp315-wasix_wasm32 on this python (homescoop#2592): ${wasix.stdout}`);
  assert.match(`${wasix.stdout}${wasix.stderr}`, /hs_tagged-1\.0-cp315-cp315-wasix_wasm32\.whl is not a supported wheel on this platform/, `${wasix.stdout}${wasix.stderr}`);
  const wasi = await ok('pip install --user --no-deps --no-index /home/tagw/hs_tagged-1.0-cp315-cp315-wasi_0_0_0_wasm32.whl && python3 -c "import hs_tagged; print(hs_tagged.VALUE)" && pip uninstall -y hs_tagged');
  assert.match(wasi.stdout, /^Successfully installed hs[-_]tagged-1\.0$/m, `pip installs the same wheel tagged cp315-cp315-wasi_0_0_0_wasm32 (homescoop#2592): ${wasi.stdout}`);
  assert.match(wasi.stdout, /^7$/m, wasi.stdout);

  const base = await ok(`python3 -m pip uninstall -y pip; ls '${o.site}'; pip --version`);
  assert.match(base.stdout, new RegExp(`^Found existing installation: pip ${Vre}\nCan't uninstall 'pip'\\. No files were found to uninstall\\.$`, 'm'), `pip uninstall of the base pip: upstream pip finds none of its RECORD's files on disk and says so, rc 0: ${base.stdout}${base.stderr}`);
  assert.match(base.stdout, new RegExp(`^pip-${Vre}\\.zip$`, 'm'), 'and the zip is still there');
  assert.match(base.stdout, from, 'and pip still runs');

  await ok('rm -rf /tmp/vp && python3 -m venv /tmp/vp');
  const boot = JSON.parse((await ok(`/tmp/vp/bin/python -c '${BOOTSTRAP}'`)).stdout);
  assert.deepEqual(boot.paths, [zip], `in a venv, ensurepip runs the base pip from the zip (cpython-ensurepip-installed-pip.patch), not the bundled wheel without bytecode: ${JSON.stringify(boot)}`);
  assert.ok(boot.args.includes('--ignore-installed'), `and installs over it: ${JSON.stringify(boot)}`);
  const vp = await ok(`/tmp/vp/bin/python -m pip --version; ls /tmp/vp/lib/python${PYV}/site-packages`);
  assert.match(vp.stdout, new RegExp(`^pip ${Vre} from /tmp/vp/lib/python${PYV.replace('.', '\\.')}/site-packages/pip `, 'm'), `python -m venv with pip installs an unpacked pip in the venv: ${vp.stdout}`);
  assert.match(vp.stdout, /^pip$/m, vp.stdout);

  await ok('mkdir -p /home/pipw');
  const res = await fetch(UPGRADE[2]);
  assert.ok(res.ok, `fetch ${UPGRADE[0]}: ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  assert.equal(createHash('sha256').update(bytes).digest('hex'), UPGRADE[1], `${UPGRADE[0]} sha256`);
  await write(`/home/pipw/${UPGRADE[0]}.b64`, bytes.toString('base64'));
  await ok(`cd /home/pipw && base64 -d ${UPGRADE[0]}.b64 > ${UPGRADE[0]} && rm ${UPGRADE[0]}.b64`);
  const wr = await run(['python3', '-c', WHEEL, '/home/pipw/hs_demo-1.0-py3-none-any.whl'], { cwd: '/home' });
  assert.equal(wr.status, 0, `the hs-demo wheel: ${wr.stderr}`);

  const userWheel = await ok('pip install --user --no-index /home/pipw/hs_demo-1.0-py3-none-any.whl && python3 -c "import hs_demo, site; print(hs_demo.VALUE, hs_demo.__file__.startswith(site.getusersitepackages()))" && pip list --user');
  assert.match(userWheel.stdout, /^42 True$/m, `pip install --user of a local wheel: ${userWheel.stdout}`);
  assert.match(userWheel.stdout, /^hs-demo\s+1\.0$/m, userWheel.stdout);

  const NEW = '26.3.1';
  const up = await ok(`pip install --user --upgrade --no-index --find-links /home/pipw pip && pip --version && python3 -c 'import sys, site, pip; print(pip.__file__); print(sys.path.index(site.getusersitepackages()) < sys.path.index("${zip}"))'`);
  assert.match(up.stdout, new RegExp(`^Successfully installed pip-${NEW.replace(/\./g, '\\.')}$`, 'm'), `pip install --user --upgrade pip: ${up.stdout}${up.stderr}`);
  assert.match(up.stdout, new RegExp(`^pip ${NEW.replace(/\./g, '\\.')} from /\\S+/\\.local/lib/python${PYV.replace('.', '\\.')}/site-packages/pip \\(python`, 'm'), `pip --version is the user pip: ${up.stdout}`);
  assert.match(up.stdout, /\/\.local\/lib\/python3\.\d+\/site-packages\/pip\/__init__\.py\nTrue$/m, `an unpacked pip in the user site, before the zip on sys.path: ${up.stdout}`);
  const down = await ok('pip uninstall -y pip && pip --version');
  assert.match(down.stdout, new RegExp(`Successfully uninstalled pip-${NEW.replace(/\./g, '\\.')}`), `pip uninstall pip removes the user pip: ${down.stdout}`);
  assert.match(down.stdout, from, `and the base pip in the zip runs again: ${down.stdout}`);
  const vup = await ok(`/tmp/vp/bin/python -m pip install --upgrade --no-index --find-links /home/pipw pip && /tmp/vp/bin/pip --version`);
  assert.match(vup.stdout, new RegExp(`^pip ${NEW.replace(/\./g, '\\.')} from /tmp/vp/lib/python${PYV.replace('.', '\\.')}/site-packages/pip `, 'm'), `pip install --upgrade pip in a venv: ${vup.stdout}`);

  const cf = (await ok(`python3 -c '${CERTIFI}' > /tmp/certifi.txt && cat /tmp/certifi.txt`)).stdout.trim().split(' ');
  assert.ok(/cacert\.pem$/.test(cf[0]) && cf[1] === 'True' && cf[2] === 'True', `pip's certifi copies cacert.pem out of the zip to a temporary file (importlib.resources.as_file): ${cf.join(' ')}`);
  const gone = await sh(`test -e '${cf[0]}'`);
  assert.notEqual(gone.status, 0, `and removes it when python exits: ${cf[0]} is still there`);

  const whl = await readBytes('/home/pipw/hs_demo-1.0-py3-none-any.whl');
  await page.evaluate((b, s) => {
    window.hsWheel = b;
    window.hsSha = s;
    window.hsLog = [];
  }, whl.toString('base64'), createHash('sha256').update(whl).digest('hex'));
  await ctx.serve(({ url }) => {
    const u = new URL(url);
    window.hsLog.push(url);
    if (u.pathname === '/simple/hs-demo/') return { status: 200, headers: [['Content-Type', 'text/html']], body: `<html><body><a href="/files/hs_demo-1.0-py3-none-any.whl#sha256=${window.hsSha}">hs_demo-1.0-py3-none-any.whl</a></body></html>` };
    if (u.pathname === '/files/hs_demo-1.0-py3-none-any.whl') return { status: 200, headers: [['Content-Type', 'application/octet-stream']], body: Uint8Array.from(atob(window.hsWheel), (c) => c.charCodeAt(0)) };
    return { status: 404, headers: [['Content-Type', 'text/plain']], body: 'not found' };
  });
  const dl = await ok('rm -rf /tmp/pipt /tmp/dl && mkdir /tmp/pipt && pip download --no-deps --index-url https://registry.cert.test/simple/ -d /tmp/dl hs-demo && ls /tmp/dl && echo "left: $(ls -A /tmp/pipt | wc -l)"', { TMPDIR: '/tmp/pipt' });
  assert.match(dl.stdout, /^hs_demo-1\.0-py3-none-any\.whl$/m, `pip download over https from the cert's registry: ${dl.stdout}${dl.stderr}`);
  assert.match(dl.stdout, /^left: 0$/m, `pip leaves nothing in TMPDIR, its cacert.pem copy included: ${dl.stdout}`);
  const log = await page.evaluate(() => window.hsLog);
  assert.deepEqual(log, ['https://registry.cert.test/simple/hs-demo/', 'https://registry.cert.test/files/hs_demo-1.0-py3-none-any.whl'], `the registry saw the index and the wheel over https: ${JSON.stringify(log)}`);
  console.log(`pip-zip: site-packages/pip-${V}.zip (${o.py} .py, each with its .pyc; stored) on sys.path through pip.pth; pip, pip3 and python -m pip run it; uninstalling it says "No files were found to uninstall"; a venv's ensurepip runs it; pip install --user --upgrade pip and --upgrade pip in a venv install pip ${NEW} unpacked, ahead of it; certifi's temporary cacert.pem is gone after the run, and pip download over https works; pip computes platform tags ${tags.platforms.join(' and ')} from sysconfig.get_platform() ${tags.platform}, so pip check calls ${want.length} py-* tagged wasix_wasm32 unsupported and pip refuses a local cp315-cp315-wasix_wasm32 wheel while it installs the same wheel tagged cp315-cp315-wasi_0_0_0_wasm32 (homescoop#2592: the py-* WHEEL tags, not pip)`);
}
