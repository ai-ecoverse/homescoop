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
    return dict(pid=os.getpid(), group=int(fields[2]), session=int(fields[3]), mask=sorted(mask), word=os.getenv("SPAWN_WORD"))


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
    env = {**os.environ, "SPAWN_WORD": "explicit environment"}
    for row, attrs in [("plain", {}), ("empty", {"setsigmask": ()}),
                       ("newgroup", {"setpgroup": 0}), ("mask", {"setsigmask": {signal.SIGUSR1}})]:
        pid = os.posix_spawn(cmd[0], [*cmd, row], env, **attrs)
        waited, status = os.waitpid(pid, 0)
        if waited != pid or os.waitstatus_to_exitcode(status) != 0:
            raise RuntimeError(row, waited, status)
    os.environ["SPAWN_SHELL"] = "caller environment"
    os.system("printf '[\"shellenv\", \"%s\"]\\n' \"$SPAWN_SHELL\"")
    status = os.system("printf '[\"shell\", %d]\\n' \"$((6 * 7))\"; exit 7")
    report("status", os.waitstatus_to_exitcode(status))
