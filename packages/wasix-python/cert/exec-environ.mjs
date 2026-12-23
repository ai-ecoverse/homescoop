const START = { EXEC_KEEP: 'kept', EXEC_CHANGE: 'old', EXEC_GONE: 'secret' };
const CHANGED = { EXEC_KEEP: 'kept', EXEC_CHANGE: 'changed', EXEC_NEW: 'new = with\nnewline' };
const GIVEN = { EXEC_GIVEN: 'by the call' };

const SCRIPT = String.raw`
import os, subprocess, sys
name, state = sys.argv[1:]
path, argv = "/usr/bin/env", ["env", "-0"]
given = {"EXEC_GIVEN": "by the call"}
if state == "changed":
    os.environ["EXEC_CHANGE"] = "changed"
    os.environ["EXEC_NEW"] = "new = with\nnewline"
    del os.environ["EXEC_GONE"]
elif state == "putenv":
    os.putenv("EXEC_CHANGE", "changed")
    os.putenv("EXEC_NEW", "new = with\nnewline")
    os.unsetenv("EXEC_GONE")
elif state == "cleared":
    os.environ.clear()
def forked(call):
    pid = os.fork()
    if not pid:
        call()
    os._exit(os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]))
calls = {
    "execv": lambda: os.execv(path, argv),
    "execl": lambda: os.execl(path, *argv),
    "execvp": lambda: os.execvp(path, argv),
    "execlp": lambda: os.execlp(path, *argv),
    "execve": lambda: os.execve(path, argv, given),
    "execle": lambda: os.execle(path, *argv, given),
    "execvpe": lambda: os.execvpe(path, argv, given),
    "execlpe": lambda: os.execlpe(path, *argv, given),
    "spawnv": lambda: os._exit(os.spawnv(os.P_WAIT, path, argv)),
    "spawnl": lambda: os._exit(os.spawnl(os.P_WAIT, path, *argv)),
    "spawnvp": lambda: os._exit(os.spawnvp(os.P_WAIT, path, argv)),
    "spawnlp": lambda: os._exit(os.spawnlp(os.P_WAIT, path, *argv)),
    "spawnve": lambda: os._exit(os.spawnve(os.P_WAIT, path, argv, given)),
    "fork and execv": lambda: forked(lambda: os.execv(path, argv)),
    "subprocess": lambda: os._exit(subprocess.call(argv)),
    "posix_spawn": lambda: os._exit(os.waitstatus_to_exitcode(os.waitpid(os.posix_spawn(path, argv, None), 0)[1])),
}
calls[name]()
`;

const BARE = ['execv', 'execl', 'execvp', 'execlp'];
const GIVES = ['execve', 'execle', 'execvpe', 'execlpe'];
const SPAWNS = ['subprocess', 'posix_spawn'];
const FORKS = ['spawnv', 'spawnl', 'spawnvp', 'spawnlp', 'fork and execv'];

const parse = (text) => Object.fromEntries(text.split('\0').filter(Boolean).map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
const mine = (env) => Object.fromEntries(Object.entries(env).filter(([name]) => name.startsWith('EXEC_')).sort());

export default async function (ctx) {
  const { run, write, assert } = ctx;
  await write('/tmp/exec_environ.py', SCRIPT);
  const wrong = [];
  const kernel = parse((await run(['env', '-0'], { cwd: '/tmp', env: START })).stdout);
  assert.ok(kernel.PATH && kernel.HOME && kernel.USER, `the kernel sets PATH, HOME and USER: ${Object.keys(kernel).join(' ')}`);
  const FILLED_IN_BY_ENV = new Set(['PWD', 'LANG', '_']);
  const kept = (seen, want) => Object.keys(seen).filter((key) => !FILLED_IN_BY_ENV.has(key) && !(key in want) && seen[key] === kernel[key]);
  let rows = 0;
  for (const fork of [false, true]) {
    const binary = fork ? 'python-fork.wasm' : 'python.wasm';
    const bare = fork ? [...BARE, ...FORKS] : BARE;
    const cases = [
      ...[...bare, ...SPAWNS].flatMap((name) => ['start', 'changed', 'putenv', 'cleared'].map((state) => [name, state])),
      ...[...GIVES, ...(fork ? ['spawnve'] : [])].map((name) => [name, 'changed']),
    ];
    for (const [name, state] of cases) {
      const given = GIVES.includes(name) || name === 'spawnve';
      const want = given ? GIVEN : { start: START, changed: CHANGED, putenv: CHANGED, cleared: {} }[state];
      const r = await run(['python3', '/tmp/exec_environ.py', name, state], { cwd: '/tmp', env: { ...START, ...(fork ? { PYTHON_FORK: 'true' } : {}) } });
      rows++;
      const seen = parse(r.stdout);
      const row = `${binary}: ${name}, ${state}`;
      if (r.status !== 0) wrong.push(`${row}: rc=${r.status} ${r.stderr}`);
      else if (JSON.stringify(mine(seen)) !== JSON.stringify(mine(want))) wrong.push(`${row}: the new program got ${JSON.stringify(mine(seen))}, not ${JSON.stringify(mine(want))}`);
      else if ((given || state === 'cleared') && kept(seen, want).length) wrong.push(`${row}: also python's own ${kept(seen, want).join(' ')}`);
      else if (!given && state !== 'cleared' && (seen.HOME !== kernel.HOME || seen.USER !== kernel.USER || !seen.PATH)) wrong.push(`${row}: HOME, USER or PATH is not python's: ${seen.HOME} ${seen.USER} ${seen.PATH}`);
    }
  }
  assert.deepEqual(wrong, [], `${wrong.length} of ${rows} rows\n${wrong.join('\n')}`);
  console.log(`exec-environ: ${rows} rows on python.wasm and python-fork.wasm: ${[...BARE, ...FORKS, 'subprocess'].join(', ')} and posix_spawn(..., None) start the new program with os.environ as it is, a changed, an added and a deleted variable included, and with nothing after os.environ.clear(); ${GIVES.join(', ')} and spawnve with the mapping they are given`);
}
