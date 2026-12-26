import { readFileSync } from 'node:fs';

export const kernelOptions = { users: 'enforce' };

const ESRCH = 'No such process';
const EINVAL = 'Invalid argument';
const ENOSYS = 'Function not implemented';
const ECHILD = 'No child process';
const EPERM = 'Operation not permitted';
const E2BIG = 'Argument list too long';
const OK = '0 -';
const failed = (why) => `-1 ${why}`;
const value = (errno) => `value ${errno} -`;

const SIGNALS = [
  ['kill absent 0', failed(ESRCH), value(71)],
  ['kill absent TERM', failed(ESRCH), value(71)],
  ['kill group absent 0', failed(ESRCH), value(71)],
  ['killpg absent 0', failed(ESRCH), value(71)],
  ['killpg absent TERM', failed(ESRCH), value(71)],
  ['kill self 0', OK],
  ['kill self 65', failed(EINVAL), value(28)],
  ['kill self -1', failed(EINVAL), value(28)],
  ['kill self 256', failed(EINVAL), OK],
  ['kill self USR1+256', failed(EINVAL), OK],
  ['handled after the refused signals', '0', '1'],
  ['kill self USR1', OK],
  ['handled after kill', '1', '2'],
  ['raise USR1', OK],
  ['handled after raise', '2', '3'],
  ['raise 0', OK],
  ['raise 65', failed(EINVAL)],
  ['raise 256', failed(EINVAL), OK],
  ['raise USR1+256', failed(EINVAL), OK],
  ['handled at the end', '2', '4'],
  ['sigqueue self USR1', failed(ENOSYS), value(28)],
  ['sigqueue self 256', failed(EINVAL), value(28)],
  ['sigaltstack query', failed(ENOSYS), value(28)],
  ['kill absent, in a thread', failed(ESRCH), value(71)],
  ['errno of the main thread', '0'],
  ['r50 done', ''],
];

const WAITS = [
  ['waitpid any, no child', failed(ECHILD)],
  ['waitpid any WNOHANG, no child', failed(ECHILD)],
  ['waitpid absent', failed(ECHILD)],
  ['wait3, no child', failed(ECHILD), failed(E2BIG)],
  ['wait3 WNOHANG, no child', failed(ECHILD), failed(E2BIG)],
  ['wait4 any, no child', failed(ECHILD), failed(E2BIG)],
  ['wait4 absent', failed(ECHILD), failed(E2BIG)],
  ['usage after the errors', 'untouched'],
  ['kill child 0', OK],
  ['killpg child 0', OK],
  ['waitpid child WNOHANG, running', OK],
  ['waitpid any WNOHANG, running', OK, failed(ECHILD)],
  ['wait3 WNOHANG, running', OK, failed(E2BIG)],
  ['wait4 any WNOHANG, running', OK, failed(E2BIG)],
  ['wait4 child WNOHANG, running', OK],
  ['status while running', 'untouched'],
  ['usage while running', 'untouched'],
  ['loop over finished children', 'seen=3 codes=3 idle=1'],
  ['waitpid with a NULL status', 'the child, address 0 untouched', 'the child, address 0 written'],
  ['wait4 child', 'the child exit=8 usage=zero', 'the child exit=8 usage=untouched'],
  ['wait3', 'the child exit=9 usage=zero', 'the child exit=9 usage=untouched'],
  ['wait4 any without usage', 'the child exit=10'],
  ['wait', 'the child exit=11'],
  ['system', '12'],
  ['kill child STOP', OK],
  ['waitpid WUNTRACED', 'the child stopped=1'],
  ['kill child CONT', OK],
  ['killpg child KILL', OK],
  ['waitpid any', 'the child killed=1'],
  ['kill child 0, waited for', failed(ESRCH), value(71)],
  ['waitpid child, waited for', failed(ECHILD)],
  ['r50 done', ''],
];

const OTHER = ['0', 'TERM', 'KILL'].map((sig) => [`kill other ${sig}`, failed(EPERM), value(63)]);

export default async function ({ assert, run, kernel, wasm, variant, kernelVersion }) {
  const baseline = process.env.R50_BASELINE === '1';
  const sections = WebAssembly.Module.customSections(new WebAssembly.Module(readFileSync(wasm)), 'slicc.libc');
  assert.equal(sections.length, 1, `${wasm}: ${sections.length} slicc.libc sections`);
  const marker = Buffer.from(sections[0]).toString('utf8');
  if (baseline) assert.equal(marker, 'wasix-sysroot 2025.9.30-49');
  else {
    assert.match(marker, /^wasix-sysroot 2025\.9\.30-\d+$/, `slicc.libc: ${JSON.stringify(marker)}`);
    assert.ok(Number(marker.split('-').pop()) >= 50, marker);
  }
  await kernel.users.add({ name: 'cone' });
  assert.equal(kernel.users.mode, 'enforce');

  let rows = 0;
  let wrong = 0;
  const check = (r, table) => {
    assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
    const got = r.stdout.trimEnd().split('\n').map((line) => {
      const at = line.indexOf(': ');
      return at < 0 ? [line, ''] : [line.slice(0, at), line.slice(at + 2)];
    });
    const loose = baseline ? new Set(['loop over finished children']) : new Set();
    const pick = (list) => list.filter(([name]) => !loose.has(name));
    const want = table.map(([name, linux, published]) => [name, baseline ? (published ?? linux) : linux]);
    assert.deepEqual(pick(got), pick(want));
    for (const name of loose) {
      const line = got.find(([n]) => n === name);
      const linux = table.find(([n]) => n === name);
      if (linux) assert.notEqual(line?.[1], linux[1], 'the published loop finds every child');
    }
    rows += table.length;
    wrong += table.filter(([name, , published]) => published !== undefined || loose.has(name)).length;
  };

  check(await run(['r50', 'signals'], { cwd: '/tmp' }), SIGNALS);
  check(await run(['r50', 'waits'], { cwd: '/tmp' }), WAITS);

  const alive = (pid) => run(['bash', '-c', `kill -0 ${pid}`], { cwd: '/tmp' });
  const started = await run(['bash', '-c', 'r50 hold >/tmp/r50.pid & for i in $(seq 100); do [ -s /tmp/r50.pid ] && break; sleep 0.1; done; cat /tmp/r50.pid'], { cwd: '/tmp' });
  const pid = Number(started.stdout.trim());
  assert.ok(pid > 1, `${started.stdout}${started.stderr}`);
  assert.equal((await alive(pid)).status, 0, 'the other user\'s process runs before the signals');
  check(await run(['r50', 'other', String(pid)], { cwd: '/tmp', user: 'cone' }), OTHER);
  assert.equal((await alive(pid)).status, 0, 'the other user\'s process runs after the refused signals');
  assert.equal((await run(['bash', '-c', `kill -KILL ${pid}`], { cwd: '/tmp' })).status, 0);

  console.log(`slicc.libc: ${marker}`);
  if (baseline)
    console.log(`r50 baseline (${variant}, slicc-kernel ${kernelVersion}): ${wrong} of ${rows} rows differ from Linux as listed: kill and killpg return the error number, signal numbers wrap at 256, waitpid(-1, WNOHANG) gives ECHILD while a child runs, wait3 and wait4 give E2BIG for every error and leave the usage unset, sigqueue and sigaltstack return EINVAL`);
  else
    console.log(`r50 (${variant}, slicc-kernel ${kernelVersion}): ${rows} rows: kill, killpg, raise, waitpid, wait3 and wait4 answer as on Linux, with errno set; sigqueue and sigaltstack fail with ENOSYS`);
}
