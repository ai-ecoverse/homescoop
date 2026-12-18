import _imp
import compileall
import os
import py_compile
import shutil
import sys
import tempfile
import time
import zipfile

ON_DISK_DIRS = ("site-packages", "lib-dynload", "venv", "ensurepip")
ON_DISK_FILES = ("build-details.json", "LICENSE.txt")


def frozen_sources(stage):
    out = []
    for name in _imp._frozen_module_names():
        if name.startswith("__"):
            continue
        _, ispkg, origname = _imp.find_frozen(name)
        if not origname:
            continue
        rel = origname.replace(".", "/") + ("/__init__.py" if ispkg else ".py")
        if not os.path.isfile(os.path.join(stage, rel)):
            sys.exit(f"stdlib-zip: frozen module {name} ({origname}) has no {rel} in {stage}")
        out.append(rel)
    if "os.py" not in out or "site.py" not in out:
        sys.exit(f"stdlib-zip: the frozen modules {out} lack os or site: not the build python")
    return sorted(set(out))


def on_disk(rel):
    top = rel.split("/", 1)[0]
    return top in ON_DISK_DIRS or rel in ON_DISK_FILES


def zip_time():
    t = max(int(os.environ.get("SOURCE_DATE_EPOCH", "315532800")), 315532800)
    return time.gmtime(t)[:6]


def entry(name, date):
    zi = zipfile.ZipInfo(name, date_time=date)
    zi.compress_type = zipfile.ZIP_STORED
    zi.create_system = 3
    zi.external_attr = 0o100644 << 16
    return zi


def write_zip(zpath, root, rels, dfile_root, date):
    source_only = []
    n_pyc = 0
    with tempfile.TemporaryDirectory() as tmp, zipfile.ZipFile(zpath, "w", zipfile.ZIP_STORED) as z:
        for rel in rels:
            src = os.path.join(root, rel)
            with open(src, "rb") as fh:
                z.writestr(entry(rel, date), fh.read())
            if not rel.endswith(".py"):
                continue
            cfile = os.path.join(tmp, "c.pyc")
            try:
                py_compile.compile(src, cfile=cfile, dfile=f"{dfile_root}/{rel}", doraise=True,
                                   invalidation_mode=py_compile.PycInvalidationMode.UNCHECKED_HASH)
            except py_compile.PyCompileError:
                source_only.append(rel)
                continue
            with open(cfile, "rb") as fh:
                z.writestr(entry(rel[:-3] + ".pyc", date), fh.read())
            n_pyc += 1
    return n_pyc, source_only


def zip_pip(site, dfile_site, date):
    infos = sorted(n for n in os.listdir(site) if n.startswith("pip-") and n.endswith(".dist-info"))
    if len(infos) != 1:
        sys.exit(f"stdlib-zip: want one pip-*.dist-info in {site}, found {infos}")
    version = infos[0][len("pip-"):-len(".dist-info")]
    rels = []
    for top in ("pip", infos[0]):
        for d, dirs, names in os.walk(os.path.join(site, top)):
            dirs.sort()
            rels += [os.path.relpath(os.path.join(d, n), site).replace(os.sep, "/") for n in names]
    rels.sort()
    with open(os.path.join(site, infos[0], "RECORD"), encoding="utf-8") as fh:
        record = sorted(line.rsplit(",", 2)[0] for line in fh.read().splitlines() if line)
    if record != rels:
        sys.exit(f"stdlib-zip: {infos[0]}/RECORD and the files under pip/ and {infos[0]}/ differ: "
                 f"{sorted(set(record) ^ set(rels))[:5]}")
    name = f"pip-{version}.zip"
    n_pyc, source_only = write_zip(os.path.join(site, name), site, rels, f"{dfile_site}/{name}", date)
    for top in ("pip", infos[0]):
        shutil.rmtree(os.path.join(site, top))
    with open(os.path.join(site, "pip.pth"), "w", encoding="utf-8") as fh:
        fh.write(name + "\n")
    return name, len(rels), n_pyc, source_only


def main():
    stage, dest_lib, prefix = sys.argv[1:4]
    pyv = os.path.basename(stage.rstrip("/"))
    if not pyv.startswith("python3."):
        sys.exit(f"stdlib-zip: {stage} is not lib/python3.X")
    zip_name = pyv.replace(".", "") + ".zip"
    frozen = frozen_sources(stage)
    files = []
    for d, dirs, names in os.walk(stage):
        dirs.sort()
        for n in names:
            rel = os.path.relpath(os.path.join(d, n), stage).replace(os.sep, "/")
            if "/__pycache__/" in f"/{rel}" or rel.endswith(".pyc"):
                sys.exit(f"stdlib-zip: {rel}: the stage must have no bytecode")
            files.append(rel)
    files.sort()
    zipped = [f for f in files if not on_disk(f)]
    for f in ON_DISK_FILES:
        if f not in files:
            sys.exit(f"stdlib-zip: no {f} in {stage}")
    for d in ON_DISK_DIRS:
        if not any(f.startswith(d + "/") for f in files):
            sys.exit(f"stdlib-zip: no {d}/ in {stage}")
    date = zip_time()
    zpath = os.path.join(dest_lib, zip_name)
    disk = os.path.join(dest_lib, pyv)
    if os.path.exists(zpath) or os.path.exists(disk):
        sys.exit(f"stdlib-zip: {zpath} or {disk} exists already")
    n_pyc, source_only = write_zip(zpath, stage, zipped, f"{prefix}/lib/{zip_name}", date)
    for rel in [f for f in files if on_disk(f)] + frozen:
        os.makedirs(os.path.dirname(os.path.join(disk, rel)), exist_ok=True)
        shutil.copy2(os.path.join(stage, rel), os.path.join(disk, rel))
    pip_zip, pip_files, pip_pyc, pip_source_only = zip_pip(os.path.join(disk, "site-packages"), f"{prefix}/lib/{pyv}/site-packages", date)
    for d in ("site-packages", "venv", "ensurepip"):
        compileall.compile_dir(os.path.join(disk, d), ddir=f"{prefix}/lib/{pyv}/{d}", quiet=2, workers=0,
                               invalidation_mode=py_compile.PycInvalidationMode.UNCHECKED_HASH)
    print(f"stdlib-zip: PASS lib/{zip_name}: {len(zipped)} files stored, {n_pyc} .pyc beside their .py"
          f"{f', {len(source_only)} source only (not valid for this python: ' + ', '.join(source_only) + ')' if source_only else ''}; "
          f"lib/{pyv} keeps {', '.join(d + '/' for d in ON_DISK_DIRS)} {', '.join(ON_DISK_FILES)} and the {len(frozen)} frozen modules' sources; "
          f"site-packages/{pip_zip}: {pip_files} files stored, {pip_pyc} .pyc beside their .py"
          f"{f', {len(pip_source_only)} source only (' + ', '.join(pip_source_only) + ')' if pip_source_only else ''}, on sys.path through pip.pth")


if __name__ == "__main__":
    main()
