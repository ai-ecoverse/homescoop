const SCRIPT = String.raw`
import errno, os, signal, subprocess, sys, time

ABSENT = 900000

def row(name, call):
    try:
        got = call()
    except OSError as e:
        got = f"{type(e).__name__} {errno.errorcode.get(e.errno, e.errno)}"
    print(f"{name}: {got}", flush=True)

def zeros(usage):
    return all(v == 0 for v in usage)

if sys.argv[1] == "hold":
    print(os.getpid(), flush=True)
    time.sleep(600)
elif sys.argv[1] == "other":
    pid = int(sys.argv[2])
    for sig in (0, signal.SIGTERM, signal.SIGKILL):
        row(f"other user's process, {int(sig)}", lambda: os.kill(pid, sig))
else:
    caught = []
    signal.signal(signal.SIGUSR1, lambda *a: caught.append(1))
    for sig in (0, signal.SIGTERM):
        row(f"kill absent, {int(sig)}", lambda: os.kill(ABSENT, sig))
        row(f"killpg absent, {int(sig)}", lambda: os.killpg(ABSENT, sig))
    row("kill self, 0", lambda: os.kill(os.getpid(), 0))
    row("kill self, 99", lambda: os.kill(os.getpid(), 99))
    row("kill self, 266", lambda: os.kill(os.getpid(), 266))
    print("caught", len(caught))
    row("kill self, SIGUSR1", lambda: os.kill(os.getpid(), signal.SIGUSR1))
    print("caught", len(caught))
    row("waitpid any, no child", lambda: os.waitpid(-1, os.WNOHANG))
    row("wait3, no child", lambda: os.wait3(os.WNOHANG))
    row("wait4, no child", lambda: os.wait4(-1, 0))

    slow = subprocess.Popen(["sleep", "300"], process_group=0)
    row("kill child, 0", lambda: os.kill(slow.pid, 0))
    row("killpg child, 0", lambda: os.killpg(slow.pid, 0))
    row("waitpid any, child running", lambda: os.waitpid(-1, os.WNOHANG))
    row("wait3, child running", lambda: os.wait3(os.WNOHANG)[:2])
    row("wait4, child running", lambda: os.wait4(-1, os.WNOHANG)[:2])
    quick = {os.posix_spawnp("bash", ["bash", "-c", f"exit {n}"], os.environ): n for n in (1, 2, 3)}
    codes = []
    end = time.monotonic() + 30
    try:
        while len(codes) < 3 and time.monotonic() < end:
            pid, status = os.waitpid(-1, os.WNOHANG)
            if pid:
                codes.append(os.waitstatus_to_exitcode(status) == quick.pop(pid))
            else:
                time.sleep(0.05)
        print("collected in a loop", codes)
    except ChildProcessError:
        print("collected in a loop, ended by ChildProcessError")
    for pid in quick:
        os.waitpid(pid, 0)
    for name, wait in (("wait3", lambda p: os.wait3(0)), ("wait4", lambda p: os.wait4(p, 0))):
        want = os.posix_spawnp("bash", ["bash", "-c", "exit 7"], os.environ)
        pid, status, usage = wait(want)
        print(name, pid == want, os.waitstatus_to_exitcode(status), "usage zero" if zeros(usage) else "usage random")
    slow.terminate()
    print("terminated", slow.wait())
    row("kill child, waited for", lambda: os.kill(slow.pid, 0))
`;

const GONE = 'ProcessLookupError ESRCH';
const NONE = 'ChildProcessError ECHILD';
const INVALID = 'OSError EINVAL';

const WANT = [
  `kill absent, 0: ${GONE}`,
  `killpg absent, 0: ${GONE}`,
  `kill absent, 15: ${GONE}`,
  `killpg absent, 15: ${GONE}`,
  'kill self, 0: None',
  `kill self, 99: ${INVALID}`,
  `kill self, 266: ${INVALID}`,
  'caught 0',
  'kill self, SIGUSR1: None',
  'caught 1',
  `waitpid any, no child: ${NONE}`,
  `wait3, no child: ${NONE}`,
  `wait4, no child: ${NONE}`,
  'kill child, 0: None',
  'killpg child, 0: None',
  'waitpid any, child running: (0, 0)',
  'wait3, child running: (0, 0)',
  'wait4, child running: (0, 0)',
  'collected in a loop [True, True, True]',
  'wait3 True 7 usage zero',
  'wait4 True 7 usage zero',
  'terminated -15',
  `kill child, waited for: ${GONE}`,
];

const OTHER = [0, 15, 9].map((sig) => `other user's process, ${sig}: PermissionError EPERM`);

export default async function (ctx) {
  const { run, write, kernel, assert } = ctx;
  await write('/tmp/kill-check.py', SCRIPT);
  await kernel.users.add({ name: 'kim' });
  for (const env of [{}, { PYTHON_FORK: 'true' }]) {
    const label = env.PYTHON_FORK ? 'the fork build' : 'python.wasm';
    const python = async (argv, more = {}) => {
      const r = await run(['python3', '/tmp/kill-check.py', ...argv], { cwd: '/tmp', env, ...more });
      assert.equal(r.status, 0, `os.kill in ${label}: rc=${r.status}\n${r.stdout}${r.stderr}`);
      return r.stdout.trim().split('\n');
    };
    const own = await python(['own']);
    assert.deepEqual(own, WANT, `os.kill and os.waitpid in ${label}: ${own.join('; ')}`);
    const started = await run(['bash', '-c', 'rm -f /tmp/kill.pid; python3 /tmp/kill-check.py hold >/tmp/kill.pid & for i in $(seq 300); do [ -s /tmp/kill.pid ] && break; sleep 0.1; done; cat /tmp/kill.pid'], { cwd: '/tmp', env });
    const pid = Number(started.stdout.trim());
    assert.ok(pid > 1, `${started.stdout}${started.stderr}`);
    const other = await python(['other', String(pid)], { user: 'kim' });
    assert.deepEqual(other, OTHER, `another user's process in ${label}: ${other.join('; ')}`);
    const end = await run(['bash', '-c', `kill -KILL ${pid}`], { cwd: '/tmp' });
    assert.equal(end.status, 0, `the refused signals left the process running: ${end.stderr}`);
  }
  console.log('os.kill and os.killpg raise ProcessLookupError, PermissionError and OSError in both builds, and os.waitpid(-1, os.WNOHANG), os.wait3 and os.wait4 answer (0, 0) while a child runs');
}
