#!/usr/bin/env bash
# Static PRESTAGE checks for wasix-python. Blocking — exit 1 on any failure.
# Usage: prestage-check.sh <python.wasm> <lib/pythonX.Y>
set -euo pipefail

WASM=${1:?python.wasm}
PYLIB=${2:?lib/pythonX.Y}
OBJDUMP="${WASM_OBJDUMP:-$(command -v wasm-objdump || true)}"
OBJDUMP="${OBJDUMP:-/opt/homebrew/Cellar/wabt/1.0.41/bin/wasm-objdump}"

PYV="$(basename "$PYLIB")"
PYV="${PYV#python}"
[[ "$PYV" =~ ^3\.[0-9]+$ ]] || { echo "PRESTAGE FAIL: $PYLIB is not lib/pythonX.Y" >&2; exit 1; }
PYVN="${PYV/./}"
WANT_SOABI="cpython-$PYVN-wasm32-wasix"
WANT_EXT=".cpython-$PYVN-wasm32-wasix.so"
WANT_MULTIARCH='wasm32-wasix'
BAD_THREADS='wasm32-wasi-threads'

fail() { echo "PRESTAGE FAIL: $*" >&2; exit 1; }
ok() { echo "PRESTAGE OK: $*"; }

test -f "$WASM" || fail "missing $WASM"
test -d "$PYLIB" || fail "missing $PYLIB"
[[ -x "$OBJDUMP" ]] || fail "wasm-objdump not found at $OBJDUMP"

# Binary substring counts (more reliable than strings|grep on large wasm)
eval "$(python3 - "$WASM" "$WANT_SOABI" "$WANT_EXT" "$BAD_THREADS" "$PYVN" <<'PY'
import sys
from pathlib import Path
b = Path(sys.argv[1]).read_bytes()
soabi, ext, bad = (sys.argv[2].encode(), sys.argv[3].encode(), sys.argv[4].encode())
print(f"WASIX_N={b.count(soabi)}")
print(f"EXT_N={b.count(ext)}")
print(f"THREADS_N={b.count(bad)}")
print(f"THREADS_SO_N={b.count(f'.cpython-{sys.argv[5]}-wasm32-wasi-threads.so'.encode())}")
PY
)"
[[ "$WASIX_N" -gt 0 ]] || fail "wasm: '$WANT_SOABI' count=$WASIX_N (need >0)"
[[ "$THREADS_N" -eq 0 ]] || fail "wasm: '$BAD_THREADS' count=$THREADS_N (need 0)"
[[ "$EXT_N" -gt 0 ]] || fail "wasm missing $WANT_EXT (count=$EXT_N)"
[[ "$THREADS_SO_N" -eq 0 ]] || fail "wasm still has wasi-threads.so suffix"
ok "wasm SOABI strings wasix=$WASIX_N ext=$EXT_N threads=$THREADS_N"

SC=$(echo "$PYLIB"/_sysconfigdata__wasi_*.py)
[[ -f "$SC" ]] || fail "no _sysconfigdata__wasi_*.py under $PYLIB"
[[ "$(basename "$SC")" == "_sysconfigdata__wasi_wasm32-wasix.py" ]] \
  || fail "sysconfigdata name is $(basename "$SC"), want _sysconfigdata__wasi_wasm32-wasix.py"
! ls "$PYLIB"/_sysconfigdata__wasi_wasm32-wasi-threads.py >/dev/null 2>&1 \
  || fail "stale _sysconfigdata__wasi_wasm32-wasi-threads.py present"

python3 - "$SC" "$WANT_SOABI" "$WANT_EXT" "$WANT_MULTIARCH" <<'PY' || fail "sysconfigdata fields disagree"
import sys
from pathlib import Path
path, soabi, ext, multi = sys.argv[1:5]
ns = {}
exec(Path(path).read_text(), ns)
v = ns["build_time_vars"]
assert v.get("SOABI") == soabi, (v.get("SOABI"), soabi)
assert v.get("EXT_SUFFIX") == ext, (v.get("EXT_SUFFIX"), ext)
assert v.get("MULTIARCH") == multi, (v.get("MULTIARCH"), multi)
for key in ("SOABI", "EXT_SUFFIX", "MULTIARCH"):
    assert "wasm32-wasi-threads" not in str(v.get(key, ""))
print("sysconfig", v["SOABI"], v["EXT_SUFFIX"], v["MULTIARCH"])
PY
ok "sysconfigdata $SC"

IMPORTS=$("$OBJDUMP" -x -j Import "$WASM") || fail "wasm-objdump cannot read $WASM"
grep -Eq '<- slicc\.posix_spawn1$' <<<"$IMPORTS" || fail "$WASM does not import slicc.posix_spawn1"
ok "$WASM imports slicc.posix_spawn1"
# 3.14.2-13 (H1, homescoop#207): user ids come from slicc-kernel through
# wasix-sysroot -20's libc (slicc.cred_get), not uid-1000 --wrap stubs.
echo "$IMPORTS" | grep -q '<- slicc\.cred_get' || fail "python.wasm does not import slicc.cred_get (wasix-sysroot -20 credentials)"
ok "uid from slicc-kernel (imports slicc.cred_get)"

python3 - "$OBJDUMP" "$WASM" <<'PY' || fail "lock check failed"
import re, subprocess, sys
objdump, wasm = sys.argv[1:3]
exp = subprocess.check_output([objdump, "-x", "-j", "Export", wasm], text=True, stderr=subprocess.STDOUT)
imp = subprocess.check_output([objdump, "-x", "-j", "Import", wasm], text=True, stderr=subprocess.STDOUT)
# 3.14.2-26: flock is libc's (wasix-sysroot -34), so no lock call is wrapped.
for name in ("__wrap_flock", "__wrap_fcntl", "__wrap_lockf"):
    if re.search(rf'->\s*"{name}"', exp):
        raise SystemExit(f"{name} is still exported: flock, fcntl locks and lockf must reach libc (wasix-sysroot -34)")
for name in ("slicc.flock", "slicc.fcntl_lock", "slicc.sem_open"):
    if f"<- {name}" not in imp and not re.search(rf'{re.escape(name)}\b', imp):
        raise SystemExit(f"python.wasm does not import {name}")
print("locks ok: flock, fcntl/lockf through libc; imports slicc.flock, slicc.fcntl_lock, slicc.sem_open")
PY
ok "flock, fcntl locks, lockf and named semaphores go to slicc-kernel"

python3 - "$WASM" <<'PY' || fail "missing builtin init symbol string"
import sys
from pathlib import Path
b = Path(sys.argv[1]).read_bytes()
need = [
    b"PyInit__bz2", b"PyInit__lzma", b"PyInit__sqlite3", b"PyInit_readline",
    b"PyInit_pwd", b"PyInit_fcntl", b"PyInit_grp", b"PyInit_termios", b"PyInit_resource",
]
missing = [s.decode() for s in need if s not in b]
if missing:
    raise SystemExit("missing: " + ", ".join(missing))
print("ok", len(need))
PY
ok "builtin init symbols present"

echo "PRESTAGE ALL CLEAR: $WASM"
