const SCRIPT = String.raw`
import queue, signal, sys, threading, time

def other():
    time.sleep(60)

lock, event, items, condition = threading.Lock(), threading.Event(), queue.Queue(), threading.Condition()
lock.acquire()
thread = threading.Thread(target=other, daemon=True)
thread.start()

def get(timeout=None):
    try:
        items.get(timeout=timeout)
    except queue.Empty:
        pass

def notified(timeout=None):
    with condition:
        condition.wait(timeout)

waits = {
    "Thread.join": thread.join,
    "Event.wait": event.wait,
    "Queue.get": get,
    "Lock.acquire": lambda timeout=-1: lock.acquire(timeout=timeout),
    "Condition.wait": notified,
}

if sys.argv[1] == "timeouts":
    for seconds, times in ((0, 200), (0.001, 1000)):
        for name, wait in waits.items():
            print(f"{name}({seconds})", end=" ", flush=True)
            signal.alarm(20)
            for _ in range(times):
                wait(seconds)
            signal.alarm(0)
            print(f"ended {times} times", flush=True)
    print("still running", thread.is_alive())
else:
    print("waiting", flush=True)
    start = time.monotonic()
    try:
        waits[sys.argv[1]]()
    except KeyboardInterrupt:
        took = time.monotonic() - start
        print("KeyboardInterrupt", "at once" if took < 20 else "late", flush=True)
        sys.exit(3)
`;

const WAITS = ['Thread.join', 'Event.wait', 'Queue.get', 'Lock.acquire', 'Condition.wait'];
const TIMEOUTS = [...[[0, 200], [0.001, 1000]].flatMap(([seconds, times]) => WAITS.map((wait) => `${wait}(${seconds}) ended ${times} times`)), 'still running True'];

export default async function (ctx) {
  const { run, pty, write, assert } = ctx;
  await write('/tmp/lock-waits.py', SCRIPT);
  for (const env of [{}, { PYTHON_FORK: 'true' }]) {
    const label = env.PYTHON_FORK ? 'the fork build' : 'python.wasm';
    const r = await run(['python3', '/tmp/lock-waits.py', 'timeouts'], { cwd: '/tmp', env });
    const got = r.stdout.trim().split('\n');
    assert.ok(r.status === 0, `waits with a short timeout end in ${label}: rc=${r.status}: ${got.join('; ')}${r.stderr.slice(-400)}`);
    assert.deepEqual(got, TIMEOUTS, `waits with a short timeout in ${label}`);
    for (const wait of WAITS) {
      const t = await pty(['python3', '/tmp/lock-waits.py', wait], {
        cwd: '/tmp',
        env,
        steps: [{ expect: 'waiting', timeoutMs: 60000 }, { sleepMs: 1000 }, { write: '\x03' }, { expect: 'KeyboardInterrupt at once', timeoutMs: 30000 }],
        timeoutMs: 30000,
      });
      assert.ok(!t.failedStep && t.status === 3, `^C ends ${wait}() in ${label}: status ${t.status}: ${JSON.stringify(t.out.slice(-400))}`);
    }
  }
  console.log(`${WAITS.join(', ')} end after a timeout of 0 and of 1 ms, and at once with ^C, in both builds`);
}
