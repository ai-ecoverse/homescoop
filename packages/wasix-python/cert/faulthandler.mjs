const SCRIPT = String.raw`
import faulthandler, os, signal, subprocess, sys

def child(code, *flags, **env):
    r = subprocess.run([sys.executable, *flags, "-c", code], capture_output=True, text=True, env={**os.environ, **env})
    return [r.returncode, r.stdout, r.stderr]

faulthandler.enable()
print("enabled", faulthandler.is_enabled())
print("disabled", faulthandler.disable(), faulthandler.is_enabled())
with open("/tmp/faulthandler.txt", "w+") as f:
    faulthandler.register(signal.SIGUSR1, file=f)
    def caught():
        os.kill(os.getpid(), signal.SIGUSR1)
    caught()
    print("unregistered", faulthandler.unregister(signal.SIGUSR1))
    f.seek(0)
    text = f.read()
print("traceback", "most recent call first" in text, " in caught" in text, " in <module>" in text)
for flags, env in ((["-X", "faulthandler"], {}), (["-X", "dev"], {}), ([], {"PYTHONFAULTHANDLER": "1"})):
    print("start", *flags, *env, child("import faulthandler; print(faulthandler.is_enabled())", *flags, **env))
for name in ("SIGSEGV", "SIGABRT"):
    rc, out, err = child(f"import signal\ndef crash():\n    signal.raise_signal(signal.{name})\ncrash()", "-X", "faulthandler")
    print(name, rc == -getattr(signal, name), "Fatal Python error: " in err, " in crash" in err)
`;

export default async function (ctx) {
  const { run, write, assert } = ctx;
  await write('/tmp/faulthandler-check.py', SCRIPT);
  const want = [
    'enabled True',
    'disabled True False',
    'unregistered True',
    'traceback True True True',
    "start -X faulthandler [0, 'True\\n', '']",
    "start -X dev [0, 'True\\n', '']",
    "start PYTHONFAULTHANDLER [0, 'True\\n', '']",
    'SIGSEGV True True True',
    'SIGABRT True True True',
  ];
  for (const env of [{}, { PYTHON_FORK: 'true' }]) {
    const r = await run(['python3', '/tmp/faulthandler-check.py'], { cwd: '/tmp', env });
    const label = env.PYTHON_FORK ? 'the fork build' : 'python.wasm';
    assert.equal(r.status, 0, `faulthandler in ${label}: rc=${r.status}\n${r.stdout}${r.stderr}`);
    assert.deepEqual(r.stdout.trim().split('\n'), want, `faulthandler in ${label}: ${r.stdout}${r.stderr}`);
  }
  console.log('faulthandler: enable(), register() with a caught SIGUSR1, -X faulthandler, -X dev and PYTHONFAULTHANDLER work in both builds, and SIGSEGV and SIGABRT print the traceback and still end python');
}
