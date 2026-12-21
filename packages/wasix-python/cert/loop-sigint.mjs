import { assertEntries, loopKernel, SINCE } from './fixtures/loop-signals.mjs';

const CAUGHT = String.raw`
import sys, time
print("spinning", flush=True)
t = time.monotonic()
try:
    while True:
        pass
except KeyboardInterrupt:
    print(f"KeyboardInterrupt after {time.monotonic() - t:.3f}", flush=True)
    sys.exit(3)
`;

const UNCAUGHT = String.raw`
print("spinning", flush=True)
while True:
    pass
`;

const steps = (expect, limit) => [{ expect: 'spinning' }, { sleepMs: 300 }, { write: '\x03' }, { expect, timeoutMs: limit * 1000 }];

export default async function (ctx) {
  const { pty, write, assert } = ctx;
  const { version, checks, limit } = loopKernel(ctx);
  await write('/tmp/loop-sigint.py', CAUGHT);
  await write('/tmp/loop-sigint-uncaught.py', UNCAUGHT);
  const caught = await pty(['python3', '/tmp/loop-sigint.py'], { cwd: '/tmp', steps: steps('KeyboardInterrupt after', limit), timeoutMs: limit * 1000 });
  const after = Number(/KeyboardInterrupt after (\d+\.\d+)/.exec(caught.out)?.[1]);
  const got = (t) => `status ${t.status}${t.failedStep ? `, no ${JSON.stringify(t.failedStep.expect)} line` : ''}: ${JSON.stringify(t.out.slice(-600))}`;
  if (!checks) {
    assert.ok(caught.failedStep && !caught.out.includes('KeyboardInterrupt'), `^C in while True: pass: on slicc-kernel ${version}, before ${SINCE}, "loopSignals" is ignored and the loop gets its SIGINT only at its next WASI call, which never comes, so no KeyboardInterrupt within ${limit} s: ${got(caught)}`);
    assertEntries(ctx);
    console.log(`loop-sigint (slicc-kernel ${version}): ^C in a busy loop raises no KeyboardInterrupt within ${limit} s, as before ${SINCE}`);
    return;
  }
  assert.ok(!caught.failedStep && caught.status === 3, `^C in while True: pass raises KeyboardInterrupt, which the script catches and exits 3, within ${limit} s on slicc-kernel ${version}: ${got(caught)}`);
  const uncaught = await pty(['python3', '/tmp/loop-sigint-uncaught.py'], { cwd: '/tmp', steps: steps('KeyboardInterrupt', limit), timeoutMs: limit * 1000 });
  assert.ok(!uncaught.failedStep && uncaught.status === 130 && uncaught.out.includes('KeyboardInterrupt'), `^C in an uncaught while True: pass prints the KeyboardInterrupt traceback and exits 130 within ${limit} s on slicc-kernel ${version}: ${got(uncaught)}`);
  assertEntries(ctx);
  console.log(`loop-sigint (slicc-kernel ${version}): ^C in while True: pass raises KeyboardInterrupt after ${after} s (caught: exit 3; uncaught: traceback, exit 130)`);
}
