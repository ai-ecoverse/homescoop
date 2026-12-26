const SINCE = '1.224.1';

const CODE = String.raw`
def row(name)
  got = begin; yield.inspect; rescue SystemCallError => e; e.class.name; end
  puts "#{name}: #{got}"
end
def ended(pid)
  1200.times { return pid if (File.read("/proc/#{pid}/stat")[/.*\) (\S)/m, 1] rescue nil) == "Z"; sleep 0.05 }
  abort "child #{pid} has not ended"
end
if ARGV[0] == "other"
  ["EXIT", "TERM", "KILL"].each { |sig| row("other user's process, #{sig}") { Process.kill(sig, ARGV[1].to_i) } }
  exit
end
caught = 0
trap("USR1") { caught += 1 }
row("absent, 0") { Process.kill(0, 900000) }
row("absent, TERM") { Process.kill(:TERM, 900000) }
row("absent group, 0") { Process.kill(0, -900000) }
row("self, 0") { Process.kill(0, $$) }
row("self, USR1") { Process.kill(:USR1, $$) }
sleep 0.05 until caught > 0
puts "caught #{caught}"
row("wait2 any, no child") { Process.wait2(-1, Process::WNOHANG) }
slow = spawn("sleep", "300", pgroup: true)
row("child, 0") { Process.kill(0, slow) }
row("child's group, 0") { Process.kill(0, -slow) }
row("wait2 any, child running") { Process.wait2(-1, Process::WNOHANG) }
quick = [1, 2, 3].to_h { |code| [spawn("bash", "-c", "exit #{code}"), code] }
right = 0
begin
  1200.times do
    break if quick.empty?
    pid, status = Process.wait2(-1, Process::WNOHANG)
    pid ? right += (status.exitstatus == quick.delete(pid) ? 1 : 0) : sleep(0.05)
  end
rescue Errno::ECHILD
  puts "no child process in the loop"
end
puts "collected in a loop: #{right}"
quick.each_key { |pid| Process.wait(pid) }
pid = ended(spawn("bash", "-c", "exit 7"))
row("ended child, 0") { Process.kill(0, pid) }
row("ended child, TERM") { Process.kill(:TERM, pid) }
row("ended child, TERM in a thread") { Thread.new { Thread.current.report_on_exception = false; Process.kill(:TERM, pid) }.value }
row("ended child, wait") { Process.wait2(pid)[1].exitstatus }
row("ended child, waited for") { Process.kill(0, pid) }
io = IO.popen(["bash", "-c", "exit 0"])
ended(io.pid)
row("ended popen, TERM") { Process.kill(:TERM, io.pid) }
io.close
row("child, KILL") { Process.kill(:KILL, slow) }
row("child, wait") { Process.wait2(slow)[1].termsig }
`;

export default async function (ctx) {
  const { run, write, assert, addUser, kernel } = ctx;
  const version = String(kernel?.version ?? '');
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(version);
  assert.ok(m, `the cert kernel's version ${JSON.stringify(version)} is not x.y.z`);
  const [major, minor, patch] = m.slice(1).map(Number);
  const linux = major > 1 || minor > 224 || (minor === 224 && patch >= 1);
  const ended = linux ? '1' : 'Errno::ESRCH';
  const want = [
    'absent, 0: Errno::ESRCH',
    'absent, TERM: Errno::ESRCH',
    'absent group, 0: Errno::ESRCH',
    'self, 0: 1',
    'self, USR1: 1',
    'caught 1',
    'wait2 any, no child: Errno::ECHILD',
    'child, 0: 1',
    "child's group, 0: 1",
    'wait2 any, child running: nil',
    'collected in a loop: 3',
    `ended child, 0: ${ended}`,
    `ended child, TERM: ${ended}`,
    `ended child, TERM in a thread: ${ended}`,
    'ended child, wait: 7',
    'ended child, waited for: Errno::ESRCH',
    `ended popen, TERM: ${ended}`,
    'child, KILL: 1',
    'child, wait: 9',
  ];
  await write('/tmp/kill-check.rb', CODE);
  const own = await run(['ruby', '/tmp/kill-check.rb'], { cwd: '/tmp' });
  assert.equal(own.status, 0, `Process.kill: rc=${own.status}\n${own.stdout}${own.stderr}`);
  const got = own.stdout.trim().split('\n');
  assert.deepEqual(got, want, `Process.kill and Process.wait2 on slicc-kernel ${version}: ${got.join('; ')}`);

  await addUser({ name: 'cone' });
  const started = await run(['bash', '-c', 'sleep 300 >/dev/null 2>&1 & echo $!'], { cwd: '/tmp' });
  const pid = Number(started.stdout.trim());
  assert.ok(pid > 1, `${started.stdout}${started.stderr}`);
  const other = await run(['ruby', '/tmp/kill-check.rb', 'other', String(pid)], { cwd: '/tmp', user: 'cone' });
  assert.equal(other.stdout, ['EXIT', 'TERM', 'KILL'].map((sig) => `other user's process, ${sig}: Errno::EPERM\n`).join(''), `another user's process: ${other.stdout}${other.stderr}`);
  const end = await run(['bash', '-c', `kill -KILL ${pid}`], { cwd: '/tmp' });
  assert.equal(end.status, 0, `the refused signals left the process running: ${end.stderr}`);
  console.log(`slicc-kernel ${version}: Process.kill raises Errno::ESRCH and Errno::EPERM when no signal was sent, and Process.wait2(-1, WNOHANG) is nil while a child runs; a child that has ended but hasn't been waited for ${linux ? 'takes a signal, as on Linux' : `gives Errno::ESRCH, as on kernels before ${SINCE}`}`);
}
