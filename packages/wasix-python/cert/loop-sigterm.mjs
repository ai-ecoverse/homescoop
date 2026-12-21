import { assertEntries, loopKernel, SINCE } from './fixtures/loop-signals.mjs';

const SCRIPT = String.raw`
import os, signal, time
stop = []
signal.signal(signal.SIGTERM, lambda signum, frame: stop.append(time.monotonic()))
with open("/tmp/loop-sigterm.pid.tmp", "w") as f:
    f.write(str(os.getpid()))
os.rename("/tmp/loop-sigterm.pid.tmp", "/tmp/loop-sigterm.pid")
t = time.monotonic()
while not stop:
    pass
print(f"stopped by signal {signal.SIGTERM.value} after {stop[0] - t:.3f}")
`;

const shell = (limit) => String.raw`
rm -f /tmp/loop-sigterm.pid
timeout -s KILL ${limit} python3 /tmp/loop-sigterm.py & job=$!
for _ in $(seq 200); do [ -s /tmp/loop-sigterm.pid ] && break; sleep 0.05; done
kill -TERM "$(cat /tmp/loop-sigterm.pid)"
wait "$job"
echo "rc=$?"
`;

export default async function (ctx) {
  const { run, write, assert } = ctx;
  const { version, checks, limit } = loopKernel(ctx);
  await write('/tmp/loop-sigterm.py', SCRIPT);
  await write('/tmp/loop-sigterm.sh', shell(limit));
  const r = await run(['bash', '/tmp/loop-sigterm.sh'], { cwd: '/tmp' });
  const rc = Number(/^rc=(\d+)$/m.exec(r.stdout)?.[1]);
  const after = Number(/^stopped by signal 15 after (\d+\.\d+)$/m.exec(r.stdout)?.[1]);
  const got = `rc=${Number.isNaN(rc) ? 'none' : rc} stdout=${JSON.stringify(r.stdout)} stderr=${JSON.stringify(r.stderr.slice(-400))}`;
  if (checks) {
    assert.ok(r.status === 0 && rc === 0 && after >= 0, `kill -TERM of while not stop: pass runs its signal.signal(SIGTERM, ...) handler, which ends the loop, within ${limit} s on slicc-kernel ${version}: ${got}`);
  } else {
    assert.ok(r.status === 0 && rc === 137 && !r.stdout.includes('stopped'), `kill -TERM of while not stop: pass: on slicc-kernel ${version}, before ${SINCE}, "loopSignals" is ignored and the handler waits for the loop's next WASI call, which never comes, so timeout -s KILL ${limit} ends it: ${got}`);
  }
  assertEntries(ctx);
  console.log(`loop-sigterm (slicc-kernel ${version}): ${checks ? `the SIGTERM handler ran ${after} s into the loop and the loop ended, exit 0` : `the SIGTERM handler never ran, timeout -s KILL ${limit} ended python (rc 137), as before ${SINCE}`}`);
}
