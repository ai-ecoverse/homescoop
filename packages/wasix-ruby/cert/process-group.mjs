const SCRIPT = String.raw`
def row(name) = puts("#{name}: #{begin; yield; rescue SystemCallError, ArgumentError => e; e.class; end}")
ours = Process.getpgrp
row('getpgrp') { ours > 0 }
row('getpgid of 0') { Process.getpgid(0) == ours }
row('getpgid of this process') { Process.getpgid($$) == ours }
child = spawn('sleep 60')
apart = spawn('sleep 60', pgroup: true)
row('getpgid of a child') { Process.getpgid(child) == ours }
row('getpgid of a child in its own group') { Process.getpgid(apart) == apart }
[child, apart].each { |pid| Process.kill(:KILL, pid); Process.wait(pid) }
row('getpgid of a child, waited for') { Process.getpgid(child) }
row('getpgid of a missing process') { Process.getpgid(900_000) }
row('trap KILL') { trap(:KILL) {} }
row('trap STOP') { trap(:STOP) {} }
row('trap USR1') { got = 0; trap(:USR1) { got += 1 }; Process.kill(:USR1, $$); sleep 0.2; got }
`;
const WANT = [
  'getpgrp: true',
  'getpgid of 0: true',
  'getpgid of this process: true',
  'getpgid of a child: true',
  'getpgid of a child in its own group: true',
  'getpgid of a child, waited for: Errno::ESRCH',
  'getpgid of a missing process: Errno::ESRCH',
  'trap KILL: Errno::EINVAL',
  'trap STOP: Errno::EINVAL',
  'trap USR1: 1',
];

export default async function (ctx) {
  const { run, assert } = ctx;
  const r = await run(['ruby', '-e', SCRIPT], { cwd: '/tmp' });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  const got = r.stdout.trimEnd().split('\n');
  assert.deepEqual(got, WANT, `process groups and traps: ${got.join('; ')}`);
  console.log(`process-group: ${WANT.length} rows: Process.getpgrp and getpgid give the real group, and trap refuses KILL and STOP`);
}
