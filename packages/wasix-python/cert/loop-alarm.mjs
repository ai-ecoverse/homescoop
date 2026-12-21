import { assertEntries, loopKernel, SINCE } from './fixtures/loop-signals.mjs';

const ALARM = String.raw`
import signal, time
class Alarm(Exception):
    pass
def on_alarm(signum, frame):
    raise Alarm
signal.signal(signal.SIGALRM, on_alarm)
t = time.monotonic()
signal.alarm(1)
try:
    while True:
        pass
except Alarm:
    print(f"caught {time.monotonic() - t:.3f}")
`;

export default async function (ctx) {
  const { run, write, assert } = ctx;
  const { version, checks, limit } = loopKernel(ctx);
  await write('/tmp/loop-alarm.py', ALARM);
  const rows = checks ? [['python3', {}], ['python', {}], ['python3', { PYTHON_FORK: 'true' }]] : [['python3', {}]];
  const seen = [];
  for (const [cmd, env] of rows) {
    const label = `${Object.entries(env).map(([k, v]) => `${k}=${v} `).join('')}${cmd}`;
    const r = await run(['timeout', '-s', 'KILL', String(limit), cmd, '/tmp/loop-alarm.py'], { cwd: '/tmp', env });
    const at = Number(/^caught (\d+\.\d+)$/m.exec(r.stdout)?.[1]);
    const got = `rc=${r.status} stdout=${JSON.stringify(r.stdout)} stderr=${JSON.stringify(r.stderr.slice(-400))}`;
    if (checks) {
      assert.ok(r.status === 0 && at >= 0.9 && at <= 5, `${label}: signal.alarm(1) with a handler that raises, around while True: pass, is caught within ${limit} s on slicc-kernel ${version}: ${got}`);
      seen.push(`${label} caught after ${at} s`);
    } else {
      assert.ok(r.status === 137 && !r.stdout.includes('caught'), `${label}: on slicc-kernel ${version}, before ${SINCE}, "loopSignals" is ignored and while True: pass gets its SIGALRM only at its next WASI call, which never comes, so timeout -s KILL ${limit} ends it: ${got}`);
      seen.push(`${label} not interrupted, ended by timeout -s KILL ${limit} (rc 137), as before ${SINCE}`);
    }
  }
  assertEntries(ctx);
  console.log(`loop-alarm (slicc-kernel ${version}): ${seen.join('; ')}`);
}
