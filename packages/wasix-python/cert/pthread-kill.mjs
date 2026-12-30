const SINCE = '1.227.9';

const SCRIPT = String.raw`
import signal, sys, threading, time
U = signal.SIGUSR1
ran = []
signal.signal(U, lambda *a: ran.append(1))
if sys.argv[1] == 'other':
    threading.Thread(target=time.sleep, args=(5,), daemon=True).start()
    time.sleep(0.3)
signal.pthread_sigmask(signal.SIG_BLOCK, [U])
signal.pthread_kill(threading.main_thread().ident, U)
time.sleep(0.3)
print('pending', U in signal.sigpending(), 'handled while blocked', len(ran))
signal.pthread_sigmask(signal.SIG_UNBLOCK, [U])
time.sleep(0.1)
print('handled after unblocking', len(ran))
`;

const HELD = 'pending True handled while blocked 0\nhandled after unblocking 1\n';

export default async function (ctx) {
  const { run, write, assert, kernel } = ctx;
  const version = String(kernel?.version ?? '');
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(version);
  assert.ok(m, `the cert kernel's version ${JSON.stringify(version)} is not x.y.z`);
  const [a, b] = [m.slice(1).map(Number), SINCE.split('.').map(Number)];
  const at = a.findIndex((n, i) => n !== b[i]);
  const held = at < 0 || a[at] > b[at];
  await write('/tmp/pthread-kill.py', SCRIPT);
  for (const env of [{}, { PYTHON_FORK: 'true' }]) {
    const label = `${env.PYTHON_FORK ? 'the fork build' : 'python.wasm'} on slicc-kernel ${version}`;
    for (const mode of held ? ['alone', 'other'] : ['alone']) {
      const r = await run(['python3', '/tmp/pthread-kill.py', mode], { cwd: '/tmp', env });
      assert.equal(r.status, 0, `pthread_kill to the main thread, ${mode}, in ${label}: ${r.stdout}${r.stderr}`);
      assert.equal(r.stdout, HELD, `a blocked signal for the main thread stays pending for it, ${mode}, in ${label}`);
    }
  }
  console.log(held
    ? `slicc-kernel ${version}: signal.pthread_kill to the main thread, which blocks the signal, stays pending for it, also while another thread runs`
    : `slicc-kernel ${version}, before ${SINCE}: signal.pthread_kill to the main thread, which blocks the signal, stays pending when no other thread runs`);
}
