"""The bytecode of lib/pythonXY.zip and lib/pythonX.Y (homescoop#181, #2557).

    pythonX.Y pyc-check.py <package lib/>

In the zip, every .py has its unchecked-hash .pyc beside it (zipimport reads
x.pyc next to x.py, never __pycache__), and there is no other bytecode.
On disk, every .py has its unchecked-hash __pycache__ .pyc, except the
sources the zip has too (the frozen modules' __file__, never imported from
disk), which must be the zip's bytes. Files that don't compile here are
allowed without a .pyc.
"""
import importlib.util
import os
import sys
import zipfile

lib = sys.argv[1]
dirs = [d for d in os.listdir(lib) if d.startswith("python3.") and os.path.isdir(os.path.join(lib, d))]
if len(dirs) != 1:
    sys.exit(f"pyc-check: want one lib/python3.X, found {dirs}")
disk = os.path.join(lib, dirs[0])
zpath = os.path.join(lib, dirs[0].replace(".", "") + ".zip")
if not os.path.isfile(zpath):
    sys.exit(f"pyc-check: no {zpath}")
problems = []


def compiles(data, name):
    try:
        compile(data, name, "exec")
    except SyntaxError:
        return False
    return True


def unchecked(data):
    return int.from_bytes(data[4:8], "little") == 0b01 and data[:4] == importlib.util.MAGIC_NUMBER


with zipfile.ZipFile(zpath) as z:
    names = set(z.namelist())
    stored = {i.filename for i in z.infolist() if i.compress_type != zipfile.ZIP_STORED}
    if stored:
        problems.append(f"{zpath}: {len(stored)} entries are not stored, e.g. {sorted(stored)[0]}")
    zipped_py = {n: z.read(n) for n in names if n.endswith(".py")}
    for n in sorted(names):
        if "__pycache__/" in n:
            problems.append(f"{zpath}: {n}: zipimport never reads __pycache__")
        elif n.endswith(".pyc") and n[:-1] not in names:
            problems.append(f"{zpath}: {n} has no source beside it")
        elif n.endswith(".pyc") and not unchecked(z.read(n)):
            problems.append(f"{zpath}: {n}: not an unchecked-hash .pyc of this python")
    for n, data in sorted(zipped_py.items()):
        if n + "c" not in names and compiles(data, n):
            problems.append(f"{zpath}: {n}: no .pyc beside it")
n_disk = 0
for d, _dirs, files in os.walk(disk):
    for f in files:
        if not f.endswith(".py"):
            continue
        py = os.path.join(d, f)
        rel = os.path.relpath(py, disk).replace(os.sep, "/")
        with open(py, "rb") as fh:
            data = fh.read()
        if rel in zipped_py:
            if zipped_py[rel] != data:
                problems.append(f"{py}: differs from {zpath}'s {rel}")
            if os.path.exists(importlib.util.cache_from_source(py)):
                problems.append(f"{py}: the zip has it, so it needs no .pyc on disk")
            continue
        n_disk += 1
        pyc = importlib.util.cache_from_source(py)
        if os.path.exists(pyc):
            with open(pyc, "rb") as fh:
                if not unchecked(fh.read(16)):
                    problems.append(f"{py}: not an unchecked-hash .pyc")
        elif compiles(data, py):
            problems.append(f"{py}: no pyc")
if problems:
    print("\n".join(problems[:40]), file=sys.stderr)
    sys.exit(f"pyc-check: FAIL {len(problems)} problems")
print(f"pyc-check: PASS {len(zipped_py)} .py in {os.path.basename(zpath)} with their unchecked-hash .pyc beside them, {n_disk} on disk with theirs in __pycache__")
