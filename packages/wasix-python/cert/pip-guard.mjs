/**
 * wasix-python 3.15.0-8: pip fails fast on homescoop-native packages
 * (numpy/scipy/pandas/matplotlib/pillow/contourpy/kiwisolver) when they are
 * not already installed, with a Python data tools / pydata hint, instead of
 * attempting an sdist build. When pydata is present (this cert's needs),
 * those names are already satisfied and a local wheel that only depends on
 * numpy installs. Pure-Python (six) still goes through pip.
 */
import { createHash } from 'node:crypto';

const SIX = [
  'six-1.17.0-py2.py3-none-any.whl',
  '4721f391ed90541fddacab5acf947aa0d3dc7d27b2e1e8eda2be8970586c3274',
  'https://files.pythonhosted.org/packages/b7/ce/149a00dd41f10bc29e5921b496af8b574d8413afcd5e30dfa0ed46c2cc5e/six-1.17.0-py2.py3-none-any.whl',
];

export default async function (ctx) {
  const { run, write, assert } = ctx;
  const env = { PIP_NO_INDEX: '1', PIP_FIND_LINKS: '/home/pgwheels', PIP_DISABLE_PIP_VERSION_CHECK: '1' };
  const sh = (script, cwd = '/home') => run(['bash', '-c', script], { cwd, env });
  const ok = async (script, cwd) => {
    const r = await sh(script, cwd);
    assert.equal(r.status, 0, `${script}: rc=${r.status}\nstdout=${r.stdout}\nstderr=${r.stderr}`);
    return r;
  };
  const fail = async (script) => {
    const r = await sh(script);
    assert.notEqual(r.status, 0, `${script}: expected non-zero, got 0\n${r.stdout}`);
    const text = `${r.stdout}\n${r.stderr}`;
    assert.match(text, /pip cannot install .+ on WASIX/, text);
    assert.match(text, /Python data tools/, text);
    assert.match(text, /\bpydata\b/, text);
    assert.match(text, /pnpm add -g @ai-ecoverse\/py-/, text);
    return text;
  };

  await ok('mkdir -p /home/pgwheels');
  const [sixName, sixSha, sixUrl] = SIX;
  const res = await fetch(sixUrl);
  assert.ok(res.ok, `fetch ${sixName}: ${res.status}`);
  const sixBytes = Buffer.from(await res.arrayBuffer());
  assert.equal(createHash('sha256').update(sixBytes).digest('hex'), sixSha, `${sixName} sha256`);
  await write(`/home/pgwheels/${sixName}.b64`, sixBytes.toString('base64'));
  await ok(`base64 -d ${sixName}.b64 > ${sixName} && rm ${sixName}.b64`, '/home/pgwheels');

  // Local wheel that depends on numpy (formulas-shaped transitive case).
  await write('/home/mkdep.py', `
import base64, hashlib, zipfile
name, ver = "hs_needs_numpy", "1.0"
di = f"{name}-{ver}.dist-info"
files = {
    f"{name}/__init__.py": "VALUE = 1\\n",
    f"{di}/METADATA": (
        f"Metadata-Version: 2.1\\nName: {name}\\nVersion: {ver}\\n"
        "Requires-Dist: numpy\\n"
    ),
    f"{di}/WHEEL": "Wheel-Version: 1.0\\nGenerator: homescoop-cert\\nRoot-Is-Purelib: true\\nTag: py3-none-any\\n",
}
record = []
with zipfile.ZipFile(f"/home/pgwheels/{name}-{ver}-py3-none-any.whl", "w") as z:
    for path, text in files.items():
        data = text.encode()
        z.writestr(path, data)
        digest = base64.urlsafe_b64encode(hashlib.sha256(data).digest()).rstrip(b"=").decode()
        record.append(f"{path},sha256={digest},{len(data)}")
    record.append(f"{di}/RECORD,,")
    z.writestr(f"{di}/RECORD", "\\n".join(record) + "\\n")
`);
  await ok('python3 /home/mkdep.py');

  // Base has pydata (cert needs): mapped names are already satisfied.
  for (const cmd of [
    'pip install numpy',
    'pip3 install NumPy',
    'python3 -m pip install scipy',
    'pip install pandas pillow',
    'pip install "matplotlib[all]"',
    'pip install contourpy',
    'pip install kiwisolver',
  ]) {
    const r = await ok(cmd);
    const text = `${r.stdout}\n${r.stderr}`;
    assert.match(text, /Requirement already satisfied/, text);
  }

  // Transitive: Requires-Dist: numpy installs once py-numpy is present.
  const dep = await ok('pip install --user hs_needs_numpy');
  assert.match(
    `${dep.stdout}\n${dep.stderr}`,
    /Successfully installed .*hs.needs.numpy|Requirement already satisfied: hs-needs-numpy/i,
    `${dep.stdout}\n${dep.stderr}`,
  );
  assert.equal(
    (await ok("python3 -c 'import hs_needs_numpy; print(hs_needs_numpy.VALUE)'")).stdout.trim(),
    '1',
  );

  // Pure-Python: py-six may already satisfy six on the base interpreter.
  const six = await ok('pip install --user six');
  assert.match(
    six.stdout,
    /Successfully installed .*six|Requirement already satisfied: six/,
    six.stdout,
  );
  assert.equal(
    (await ok("python3 -c 'import six; print(six.__version__)'")).stdout.trim(),
    '1.17.0',
  );

  const npver = (await ok("python3 -c 'import importlib.metadata as m; print(m.version(\"numpy\"))'")).stdout.trim();
  const unusable = [
    ['pip install "numpy<2"', 'this install asks for numpy<2'],
    ['pip3 install "NumPy>=1,<2"', 'this install asks for numpy<2,>=1'],
    ['pip install --target /home/pgt numpy', '--target and --ignore-installed look for another copy, as pip download and pip wheel do; a package that only needs it installs with --no-deps'],
    ['python3 -m pip install --target /home/pgt hs_needs_numpy', '--target and --ignore-installed look for another copy'],
    ['pip install --ignore-installed numpy', '--target and --ignore-installed look for another copy'],
    ['pip install --force-reinstall numpy', '--force-reinstall looks for another copy'],
  ];
  const refused = [];
  for (const [cmd, why] of unusable) {
    const text = await fail(cmd);
    const want = `numpy ${npver} is installed (@ai-ecoverse/py-numpy), but pip can't use it: ${why}`;
    assert.ok(text.includes(want), `${cmd}: want "${want}"\n${text}`);
    assert.doesNotMatch(text, /No matching distribution|Could not find a version/, `${cmd} stops at the guard: ${text}`);
    refused.push(cmd);
  }
  const satisfied = [];
  for (const cmd of ['pip install "numpy>=2"', `pip install "numpy==${npver}"`, 'pip install --prefix /home/pgp numpy', 'pip install --user numpy']) {
    const r = await ok(cmd);
    assert.match(`${r.stdout}\n${r.stderr}`, /Requirement already satisfied: numpy/, `${cmd}: ${r.stdout}${r.stderr}`);
    satisfied.push(cmd);
  }
  const nodeps = await ok('pip install --target /home/pgt --no-deps hs_needs_numpy && ls /home/pgt');
  assert.match(nodeps.stdout, /Successfully installed hs.needs.numpy-1\.0/, nodeps.stdout);
  assert.match(nodeps.stdout, /^hs_needs_numpy$/m, nodeps.stdout);
  assert.doesNotMatch(nodeps.stdout, /^numpy/m, `--no-deps leaves numpy out of the target: ${nodeps.stdout}`);

  const natives = JSON.parse((await ok(`python3 -c 'import json, importlib.metadata as m, _slicc_pip as g
v = {}
for n in g.HOMESCOOP_PIP_NATIVE:
    try:
        v[n] = m.version(n)
    except Exception:
        pass
print(json.dumps(v))'`)).stdout.trim());
  assert.equal(natives.numpy, npver, JSON.stringify(natives));
  const sdists = Object.entries(natives).flatMap(([n, v]) => [`${n}-${v}.tar.gz`, `${n}-1.0.tar.gz`]);
  await ok(`mkdir -p /home/pgsame /home/pgsdist /home/pgwheel && for f in ${sdists.join(' ')}; do printf fixture > /home/pgsame/$f; cp /home/pgsame/$f /home/pgsdist/; cp /home/pgsame/$f /home/pgwheel/; done && printf fixture > /home/pgsdist/numpy-99.0.0.tar.gz && printf fixture > /home/pgwheel/numpy-99.0.0-py3-none-any.whl`);
  const upToDate = [
    ['pip install --upgrade numpy', ['numpy']],
    ['PIP_FIND_LINKS=/home/pgsame pip install -U numpy', ['numpy']],
    ['PIP_FIND_LINKS=/home/pgsame pip3 install --upgrade NumPy', ['numpy']],
    [`PIP_FIND_LINKS=/home/pgsame python3 -m pip install -U ${Object.keys(natives).join(' ')}`, Object.keys(natives)],
  ];
  for (const [cmd, names] of upToDate) {
    const r = await ok(cmd);
    const text = `${r.stdout}\n${r.stderr}`;
    for (const n of names) {
      assert.match(text, new RegExp(`Requirement already satisfied: ${n} `, 'i'), `${cmd}: pip keeps the installed ${n} when the index has nothing newer: ${text}`);
    }
    assert.doesNotMatch(text, /pip cannot install|Successfully installed|Processing |Preparing metadata/, `${cmd}: ${text}`);
  }
  const newer = [
    ['PIP_FIND_LINKS=/home/pgsdist pip install -U numpy', '--upgrade finds numpy 99.0.0, which pip would build from source'],
    ['PIP_FIND_LINKS=/home/pgsdist python3 -m pip install --upgrade numpy scipy', '--upgrade finds numpy 99.0.0, which pip would build from source'],
    ['PIP_FIND_LINKS=/home/pgwheel pip install -U numpy', '--upgrade finds numpy 99.0.0, which would replace it'],
  ];
  for (const [cmd, why] of newer) {
    const text = await fail(cmd);
    const want = `numpy ${npver} is installed (@ai-ecoverse/py-numpy), but pip can't use it: ${why}`;
    assert.ok(text.includes(want), `${cmd}: want "${want}"\n${text}`);
    assert.doesNotMatch(text, /Processing |Preparing metadata|Successfully installed/, `${cmd} stops before pip fetches numpy 99.0.0: ${text}`);
    refused.push(cmd);
  }

  // Fresh venv without system site-packages: natives missing → refuse; six ok.
  await ok('python3 -m venv /home/pgv');
  await fail('/home/pgv/bin/pip install numpy');
  const venvSix = await ok('/home/pgv/bin/pip install six');
  assert.match(venvSix.stdout, /Successfully installed .*six/, venvSix.stdout);

  console.log(
    'pip-guard: with pydata present natives are satisfied and deps install; '
      + `${refused.join(', ')} stop at once with the installed numpy ${npver} and why pip can't use it; `
      + `${satisfied.join(', ')} are already satisfied; --target --no-deps of a package that needs numpy installs without it; `
      + `${upToDate.map(([c]) => c).join(', ')} keep the installed ${Object.keys(natives).join(', ')} with exit 0 when the index has nothing newer; `
      + 'a plain venv refuses numpy and still installs six',
  );
}
