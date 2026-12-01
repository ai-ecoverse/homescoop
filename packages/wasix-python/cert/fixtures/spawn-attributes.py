import errno
import json
import os
import signal
import subprocess
import sys


def report(row, value):
    print(json.dumps([row, value]), flush=True)


def state():
    with open("/proc/self/stat") as stat:
        fields = stat.read().rsplit(") ", 1)[1].split()
    mask = signal.pthread_sigmask(signal.SIG_BLOCK, set())
    return dict(pid=os.getpid(), group=int(fields[2]), session=int(fields[3]), mask=sorted(mask))


if len(sys.argv) > 1:
    report(sys.argv[1], state())
else:
    signal.pthread_sigmask(signal.SIG_SETMASK, {signal.SIGUSR2})
    report("parent", state())
    cmd = [sys.executable, __file__]
    subprocess.run([*cmd, "session"], start_new_session=True, check=True)
    try:
        subprocess.run([*cmd, "group"], process_group=0, check=True)
    except OSError as exc:
        if exc.errno != errno.ENOTSUP:
            raise
        report("group", "ENOTSUP")
    for row, attrs in [("plain", {}), ("newgroup", {"setpgroup": 0}), ("mask", {"setsigmask": {signal.SIGUSR1}})]:
        pid = os.posix_spawn(cmd[0], [*cmd, row], os.environ, **attrs)
        waited, status = os.waitpid(pid, 0)
        if waited != pid or os.waitstatus_to_exitcode(status) != 0:
            raise RuntimeError(row, waited, status)
    os.environ["SPAWN_WORD"] = "from the parent"
    status = os.system("printf '[\"shell\", \"%s\"]\\n' \"$SPAWN_WORD\"; exit 7")
    report("status", os.waitstatus_to_exitcode(status))
