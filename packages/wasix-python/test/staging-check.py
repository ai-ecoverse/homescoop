"""Staging check for wasix-python (homescoop#181): no host artefacts.

Fails on native (ELF/Mach-O) binaries, non-wasm or foreign-suffix extension
modules, platform wheels, and build-machine paths in text files.

    python3 staging-check.py <package dir>
"""
import fnmatch
import os
import sys

dest = sys.argv[1]
libs = [d for d in os.listdir(os.path.join(dest, "lib")) if d.startswith("python3.")]
if len(libs) != 1:
    sys.exit(f"staging-check: want one lib/python3.X, found {libs}")
ext_suffix = f".cpython-{libs[0][len('python'):].replace('.', '')}-wasm32-wasix.so"
# The build machine's own roots (the fixed build root under /tmp is the
# package's documented build prefix and may appear in sysconfig).
host_paths = [b"/opt/homebrew"]
for var in ("HOME", "GITHUB_WORKSPACE", "HOMESCOOP_ROOT", "RUNNER_TEMP"):
    v = os.environ.get(var, "")
    if len(v) > 1:
        host_paths.append(v.encode())
# Build configuration records: they name the build tree and toolchain by
# design (sysconfig's CC, LDFLAGS, LLVM_PROF_MERGER, ...).
CONFIG_RECORDS = ("_sysconfigdata*.py", "_sysconfig_vars*.json")
UPSTREAM_TEXT = {
    (f"lib/{libs[0]}/site-packages/pip/_vendor/platformdirs/macos.py", b"/opt/homebrew"): b"# $HOMEBREW_PREFIX, such as /opt/homebrew or /usr/local",
}


def upstream_text(rel, hp, data, i):
    text = UPSTREAM_TEXT.get((rel, hp))
    if text is None:
        return False
    k = text.find(hp)
    return i >= k and data[i - k:i - k + len(text)] == text


NATIVE = (b"\x7fELF", b"\xcf\xfa\xed\xfe", b"\xce\xfa\xed\xfe", b"\xca\xfe\xba\xbe")
TEXT = (".py", ".pc", ".json", ".txt", ".cfg", ".h", ".pth", ".toml")
bad = []
for root, _dirs, files in os.walk(dest):
    for f in files:
        p = os.path.join(root, f)
        with open(p, "rb") as fh:
            head = fh.read(4)
        if head in NATIVE:
            bad.append(f"native binary: {p}")
        if f.endswith((".so", ".dylib")):
            if head != b"\x00asm":
                bad.append(f"non-wasm shared object: {p}")
            elif not f.endswith(ext_suffix):
                bad.append(f"foreign extension suffix: {p}")
        if f.endswith(".whl") and not f.endswith("-none-any.whl"):
            bad.append(f"platform wheel: {p}")
        config = any(fnmatch.fnmatch(f, g) for g in CONFIG_RECORDS) or (
            f == "Makefile" and os.path.basename(root).startswith("config-"))
        if f.endswith(TEXT) and not config:
            with open(p, "rb") as fh:
                data = fh.read()
            rel = os.path.relpath(p, dest).replace(os.sep, "/")
            for hp in host_paths:
                i = data.find(hp)
                while i >= 0 and upstream_text(rel, hp, data, i):
                    i = data.find(hp, i + 1)
                if i >= 0:
                    ctx = data[max(0, i - 80):i + 60].decode("utf-8", "replace").replace("\n", " ")
                    bad.append(f"host path {hp.decode()} in {p}: ...{ctx}...")
if bad:
    print("\n".join(bad[:50]), file=sys.stderr)
    sys.exit(f"staging-check: {len(bad)} host artefacts")
print("staging-check: no native binaries, host paths or platform wheels")
