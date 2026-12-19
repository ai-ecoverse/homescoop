/**
 * Host unit tests for stdlib/_slicc_pip.py (no WASIX runtime).
 *   node --test packages/wasix-python/test/pip-guard.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const stdlib = join(here, '..', 'stdlib');

function py(code) {
  const r = spawnSync('python3', ['-c', code], {
    encoding: 'utf8',
    env: { ...process.env, PYTHONPATH: stdlib },
  });
  if (r.status !== 0) {
    throw new Error(`python3 failed (rc ${r.status}):\n${r.stderr || r.stdout}`);
  }
  return (r.stdout || '').trimEnd();
}

test('_slicc_pip: map covers the native pydata set and leaves pure-Python alone', () => {
  const out = py(`
import json, _slicc_pip as g
print(json.dumps({
  "numpy": g.lookup("NumPy"),
  "scipy": g.lookup("scipy"),
  "pandas": g.lookup("pandas"),
  "matplotlib": g.lookup("matplotlib"),
  "pillow": g.lookup("Pillow"),
  "contourpy": g.lookup("contourpy"),
  "kiwisolver": g.lookup("kiwisolver"),
  "cffi": g.lookup("CFFI"),
  "cryptography": g.lookup("cryptography"),
  "pynacl": g.lookup("PyNaCl"),
  "bcrypt": g.lookup("bcrypt"),
  "pyopenssl": g.lookup("pyOpenSSL"),
  "pycparser": g.lookup("pycparser"),
  "six": g.lookup("six"),
  "formulas": g.lookup("formulas"),
  "packaging": g.lookup("packaging"),
  "fonttools": g.lookup("fonttools"),
  "cycler": g.lookup("cycler"),
  "extras": g.lookup("numpy[test]"),
}))
`);
  const m = JSON.parse(out);
  assert.equal(m.numpy, '@ai-ecoverse/py-numpy');
  assert.equal(m.scipy, '@ai-ecoverse/py-scipy');
  assert.equal(m.pandas, '@ai-ecoverse/py-pandas');
  assert.equal(m.matplotlib, '@ai-ecoverse/py-matplotlib');
  assert.equal(m.pillow, '@ai-ecoverse/py-pillow');
  assert.equal(m.contourpy, '@ai-ecoverse/py-contourpy');
  assert.equal(m.kiwisolver, '@ai-ecoverse/py-kiwisolver');
  assert.equal(m.cffi, '@ai-ecoverse/py-cffi');
  assert.equal(m.cryptography, '@ai-ecoverse/py-cryptography');
  assert.equal(m.pynacl, '@ai-ecoverse/py-pynacl');
  assert.equal(m.bcrypt, '@ai-ecoverse/py-bcrypt');
  assert.equal(m.pyopenssl, null, 'pyOpenSSL is pure Python');
  assert.equal(m.pycparser, null, 'pycparser is pure Python');
  assert.equal(m.six, null);
  assert.equal(m.formulas, null);
  assert.equal(m.packaging, null);
  assert.equal(m.fonttools, null);
  assert.equal(m.cycler, null);
  assert.equal(m.extras, '@ai-ecoverse/py-numpy');
});

test('_slicc_pip: hint names pydata / Install/Update and pnpm add -g', () => {
  const out = py(`
import _slicc_pip as g
print(g.refuse("numpy"))
`);
  assert.match(out, /pip cannot install numpy on WASIX/);
  assert.match(out, /Python data tools/);
  assert.match(out, /\bpydata\b/);
  assert.match(out, /Install\/Update/);
  assert.match(out, /pnpm add -g @ai-ecoverse\/py-numpy/);
  assert.match(out, /pip install six/);
  assert.match(out, /already satisfied/);
  assert.equal(py('import _slicc_pip as g; print(g.refuse("six"))'), 'None');
});

test('_slicc_pip: refuse skips names already on importlib.metadata', () => {
  const out = py(`
import types, _slicc_pip as g

# Pretend numpy is installed the way py-numpy is.
class Dist:
    pass
meta = types.ModuleType("importlib.metadata")
def distribution(name):
    if name == "numpy":
        return Dist()
    raise Exception("not found")
meta.distribution = distribution
import sys
sys.modules["importlib.metadata"] = meta

assert g.already_installed("numpy") is True
assert g.already_installed("scipy") is False
assert g.refuse("numpy") is None
assert "pydata" in (g.refuse("scipy") or "")
print("ok")
`);
  assert.equal(out, 'ok');
});

test('_slicc_pip: install() wraps Factory.find_candidates', () => {
  const out = py(`
import types, _slicc_pip as g

class Factory:
    def find_candidates(self, identifier, *a, **k):
        return ["ok:" + identifier]

mod = types.ModuleType("pip._internal.resolution.resolvelib.factory")
mod.Factory = Factory
import sys
sys.modules[mod.__name__] = mod

# Fake InstallationError where pip keeps it.
exc = types.ModuleType("pip._internal.exceptions")
class InstallationError(Exception):
    pass
exc.InstallationError = InstallationError
sys.modules["pip"] = types.ModuleType("pip")
sys.modules["pip._internal"] = types.ModuleType("pip._internal")
sys.modules["pip._internal.exceptions"] = exc

# No distributions present → numpy blocked, six allowed.
meta = types.ModuleType("importlib.metadata")
def distribution(name):
    raise Exception("not found")
meta.distribution = distribution
sys.modules["importlib.metadata"] = meta

g._patched = False
g.install()
f = Factory()
try:
    f.find_candidates("numpy")
    print("FAIL: numpy was allowed")
except InstallationError as e:
    print("blocked:" + ("pydata" in str(e) and "numpy" in str(e) and "OK" or str(e)))
print("six:" + f.find_candidates("six")[0])

# With numpy present, find_candidates must not refuse.
def distribution2(name):
    if name == "numpy":
        return object()
    raise Exception("not found")
meta.distribution = distribution2
print("numpy-present:" + f.find_candidates("numpy")[0])
`);
  assert.match(out, /^blocked:OK$/m);
  assert.match(out, /^six:ok:six$/m);
  assert.match(out, /^numpy-present:ok:numpy$/m);
});

test('_slicc_pip: the native-crypto hint names the py-* package, not pydata or matplotlib', () => {
  const out = py(`
import _slicc_pip as g
print(g.hint_message([("cryptography", ""), ("PyNaCl", "")]))
print("=====")
print(g.hint_message([("bcrypt", "")]))
print("=====")
print(g.hint_message([("kiwisolver", "")]))
`);
  const [two, one, kiwi] = out.split('=====\n');
  assert.match(two, /pip cannot install cryptography, pynacl on WASIX/);
  assert.match(two, /Install the homescoop builds:\n {2}pnpm add -g @ai-ecoverse\/py-cryptography @ai-ecoverse\/py-pynacl/);
  assert.match(two, /Once they are installed, dependents/);
  assert.match(one, /Install the homescoop build:\n {2}pnpm add -g @ai-ecoverse\/py-bcrypt/);
  assert.match(one, /Once it is installed, dependents/);
  for (const t of [two, one]) {
    assert.doesNotMatch(t, /matplotlib|pydata|Python data tools/, t);
  }
  assert.match(kiwi, /pulls these in via matplotlib/);
});

test('_slicc_pip: --upgrade of an installed native refuses only when the index has a newer release', () => {
  const out = py(`
import json, types, _slicc_pip as g

class V:
    def __init__(self, s):
        self.s = s
        self.t = tuple(int(x) for x in s.split("."))
    def __gt__(self, o):
        return self.t > o.t
    def __str__(self):
        return self.s

class Spec:
    def __init__(self, text="", items=(), ok=True):
        self.text, self.items, self.ok = text, items, ok
    def contains(self, v, prereleases=True):
        return self.ok
    def __iter__(self):
        return iter(self.items)
    def __and__(self, o):
        return Spec(self.text + o.text, self.items + o.items, self.ok and o.ok)
    def __str__(self):
        return self.text

class Hashes:
    def __init__(self, n):
        self.n = n
    def __and__(self, o):
        return Hashes(self.n + o.n)

def ican(v, wheel=False, yanked=False):
    return types.SimpleNamespace(version=V(v), link=types.SimpleNamespace(is_wheel=wheel, is_yanked=yanked))

class Finder:
    def __init__(self, icans):
        self.icans, self.asked = icans, []
    def find_best_candidate(self, project_name, specifier=None, hashes=None):
        self.asked.append([project_name, str(specifier), getattr(hashes, "n", None)])
        return types.SimpleNamespace(applicable_candidates=self.icans)

class Req:
    def __init__(self, spec):
        self.ireq = types.SimpleNamespace(req=types.SimpleNamespace(specifier=spec), hashes=lambda trust_internet: Hashes(["ireq"]))
    def get_candidate_lookup(self):
        return None, self.ireq

def factory(icans, finder=True):
    f = types.SimpleNamespace(_installed_dists={"numpy": types.SimpleNamespace(version=V("2.5.4"))}, _force_reinstall=False)
    if finder:
        f._finder = Finder(icans)
    return f

def upgrade(icans, spec=None, finder=True, ident="numpy"):
    f = factory(icans, finder)
    reqs = {ident: [Req(spec or Spec())]}
    msg = g.refusal(f, ident, reqs, types.SimpleNamespace(specifier=Spec(), hashes=Hashes(["constraint"])), False)
    return {"msg": msg, "asked": getattr(getattr(f, "_finder", None), "asked", None)}

older = [ican("1.0"), ican("2.5.4")]
print(json.dumps({
    "none": upgrade([]),
    "same": upgrade(older),
    "sdist": upgrade(older + [ican("99.0")]),
    "wheel": upgrade(older + [ican("99.0", wheel=True)]),
    "yanked": upgrade(older + [ican("99.0", yanked=True)]),
    "all-yanked-pinned": upgrade([ican("99.0", yanked=True)], Spec("==99.0", (types.SimpleNamespace(operator="==", version="99.0"),))),
    "all-yanked": upgrade([ican("99.0", yanked=True)]),
    "excluded": upgrade(older, Spec("<2", ok=False)),
    "no-finder": upgrade(older + [ican("99.0")], finder=False),
    "extras": upgrade(older + [ican("99.0")], ident="numpy[test]"),
    "kept": g.refusal(factory(older + [ican("99.0")]), "numpy", {"numpy": []}, types.SimpleNamespace(specifier=Spec(), hashes=None), True),
}))
`);
  const r = JSON.parse(out);
  for (const k of ['none', 'same', 'yanked', 'all-yanked']) assert.equal(r[k].msg, null, `${k}: ${JSON.stringify(r[k])}`);
  assert.deepEqual(r.same.asked, [['numpy', '', ['constraint', 'ireq']]]);
  const have = "numpy 2.5.4 is installed (@ai-ecoverse/py-numpy), but pip can't use it: ";
  assert.ok(r.sdist.msg.includes(`${have}--upgrade finds numpy 99.0, which pip would build from source.`), r.sdist.msg);
  assert.match(r.sdist.msg, /Python data tools/);
  assert.ok(r.wheel.msg.includes(`${have}--upgrade finds numpy 99.0, which would replace it.`), r.wheel.msg);
  assert.ok(r['all-yanked-pinned'].msg.includes(`${have}--upgrade finds numpy 99.0, which pip would build from source.`), r['all-yanked-pinned'].msg);
  assert.ok(r.excluded.msg.includes(`${have}this install asks for numpy<2.`), r.excluded.msg);
  assert.equal(r.excluded.asked.length, 0, 'a specifier that excludes the installed copy refuses without asking the index');
  assert.ok(r['no-finder'].msg.includes(`${have}--upgrade looks for a newer copy.`), r['no-finder'].msg);
  assert.equal(r.extras.asked[0][0], 'numpy', 'the finder gets the name without extras');
  assert.ok(r.extras.msg.includes('--upgrade finds numpy 99.0'), r.extras.msg);
  assert.equal(r.kept, null, 'without --upgrade the installed copy is used and the index is not asked');
});
