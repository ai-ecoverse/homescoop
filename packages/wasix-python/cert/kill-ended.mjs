const SINCE = '1.224.1';

const SCRIPT = String.raw`
import errno, os, signal, subprocess, threading, time

def row(name, call):
    try:
        got = call()
    except OSError as e:
        got = f"{type(e).__name__} {errno.errorcode.get(e.errno, e.errno)}"
    print(f"{name}: {got}", flush=True)

def in_thread(call):
    t = threading.Thread(target=call)
    t.start()
    t.join()

def ended(pid):
    end = time.monotonic() + 60
    while time.monotonic() < end:
        try:
            with open(f"/proc/{pid}/stat") as f:
                if f.read().rsplit(")", 1)[1].split()[0] == "Z":
                    return pid
        except FileNotFoundError:
            pass
        time.sleep(0.05)
    raise SystemExit(f"child {pid} has not ended")

command = ["bash", "-c", "exit 7"]
pid = ended(os.posix_spawnp("bash", command, os.environ))
for sig in (0, signal.SIGTERM, signal.SIGKILL):
    row(f"os.kill, {int(sig)}", lambda: os.kill(pid, sig))
in_thread(lambda: row("os.kill in a thread, 15", lambda: os.kill(pid, signal.SIGTERM)))
row("exit status", lambda: os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]))
row("os.kill, waited for", lambda: os.kill(pid, 0))

child = subprocess.Popen(command)
ended(child.pid)
row("os.kill of a Popen", lambda: os.kill(child.pid, signal.SIGTERM))
row("Popen.send_signal", lambda: child.send_signal(signal.SIGTERM))
row("Popen.wait", child.wait)
child = subprocess.Popen(command)
ended(child.pid)
row("Popen.terminate in a thread", lambda: in_thread(child.terminate))
row("Popen.wait", child.wait)

stop = threading.Event()
thread = threading.Thread(target=stop.wait)
thread.start()
row("pthread_kill of a running thread, 0", lambda: signal.pthread_kill(thread.ident, 0))
stop.set()
thread.join()
`;

const GONE = 'ProcessLookupError ESRCH';

export default async function (ctx) {
  const { run, write, assert, kernel } = ctx;
  const version = String(kernel?.version ?? '');
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(version);
  assert.ok(m, `the cert kernel's version ${JSON.stringify(version)} is not x.y.z`);
  const [major, minor, patch] = m.slice(1).map(Number);
  const linux = major > 1 || minor > 224 || (minor === 224 && patch >= 1);
  const ended = linux ? 'None' : GONE;
  const want = [
    `os.kill, 0: ${ended}`,
    `os.kill, 15: ${ended}`,
    `os.kill, 9: ${ended}`,
    `os.kill in a thread, 15: ${ended}`,
    'exit status: 7',
    `os.kill, waited for: ${GONE}`,
    `os.kill of a Popen: ${ended}`,
    'Popen.send_signal: None',
    'Popen.wait: 7',
    'Popen.terminate in a thread: None',
    'Popen.wait: 7',
    `pthread_kill of a running thread, 0: ${linux ? 'None' : 'OSError EINVAL'}`,
  ];
  await write('/tmp/kill-ended.py', SCRIPT);
  for (const env of [{}, { PYTHON_FORK: 'true' }]) {
    const label = `${env.PYTHON_FORK ? 'the fork build' : 'python.wasm'} on slicc-kernel ${version}`;
    const r = await run(['python3', '/tmp/kill-ended.py'], { cwd: '/tmp', env });
    assert.equal(r.status, 0, `an ended child in ${label}: rc=${r.status}\n${r.stdout}${r.stderr}`);
    const got = r.stdout.trim().split('\n');
    assert.deepEqual(got, want, `a child that has ended but hasn't been waited for, in ${label}: ${got.join('; ')}`);
  }
  console.log(linux
    ? `slicc-kernel ${version}: os.kill of a child that has ended succeeds until it is waited for, as on Linux, and so does pthread_kill with signal 0 to a running thread`
    : `slicc-kernel ${version}, before ${SINCE}: os.kill of a child that has ended raises ProcessLookupError before it is waited for, and pthread_kill with signal 0 to another thread OSError; Popen.send_signal and terminate work`);
}
