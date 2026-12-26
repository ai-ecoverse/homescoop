const SINCE = '1.224.1';
const SCRIPT = String.raw`
use strict; use warnings; use POSIX qw(:sys_wait_h :signal_h); use Time::HiRes qw(sleep time);
$| = 1; my $ABSENT = 900000;
sub row { my ($name, $call) = @_; $! = 0; my $got = $call->(); my $why = $!{ESRCH} ? " ESRCH" : $!{EPERM} ? " EPERM" : $!{EINVAL} ? " EINVAL" : $!{ECHILD} ? " ECHILD" : ""; print "$name: ", $got // "undef", $got && $got > 0 ? "" : $why, "\n" }
sub start { my @command = @_; my $pid = fork // die "fork: $!"; if (!$pid) { exec @command or POSIX::_exit(127) } $pid }
my ($mode, $other) = @ARGV;
if ($mode eq "hold") { print "$$\n"; CORE::sleep 600; exit }
if ($mode eq "other") { row("other user's process, $_" => sub { kill $_, $other }) for 0, "TERM", "KILL"; exit }

my $caught = 0; $SIG{USR1} = sub { $caught++ };
for my $sig (0, "TERM") { row("kill absent, $sig" => sub { kill $sig, $ABSENT }); row("kill absent group, $sig" => sub { kill $sig, -$ABSENT }) }
row("POSIX::kill absent" => sub { POSIX::kill($ABSENT, 0) });
row("kill self, 0" => sub { kill 0, $$ }); row("kill self, 99" => sub { kill 99, $$ }); row("kill self, 266" => sub { kill 266, $$ });
print "caught $caught\n"; row("kill self, USR1" => sub { kill USR1 => $$ }); print "caught $caught\n";
row("kill self and absent, 0" => sub { kill 0, $$, $ABSENT });
row("waitpid any, no child" => sub { waitpid -1, WNOHANG }); row("wait, no child" => sub { wait });

my $slow = start(sleep => 300);
row("kill child, 0" => sub { kill 0, $slow });
row("waitpid any, child running" => sub { waitpid -1, WNOHANG });
row("waitpid child, child running" => sub { waitpid $slow, WNOHANG });
my %quick = map { start("bash", "-c", "exit $_") => $_ } 1 .. 3; my @codes; my $end = time + 30;
while (%quick && time < $end) { my $pid = waitpid -1, WNOHANG; last if $pid < 0; if ($pid) { push @codes, ($? >> 8) == delete $quick{$pid} ? "right" : "wrong" } else { sleep 0.05 } }
print "collected in a loop: @codes\n"; waitpid $_, 0 for keys %quick;
{ my %got; my $all; local $SIG{CHLD} = sub { while ((my $pid = waitpid -1, WNOHANG) > 0) { $got{$pid} = $? >> 8 } };
  my @pids = map { start("bash", "-c", "exit $_") } 4, 5; my $end = time + 30; sleep 0.05 while keys %got < 2 && time < $end; print "collected in \$SIG{CHLD}: ", join(" ", map { $got{$_} // "none" } @pids), "\n" }
row("kill child, TERM" => sub { kill TERM => $slow }); waitpid $slow, 0; print "terminated by ", $? & 127, "\n";
my $ended = start("bash", "-c", "exit 7"); my $until = time + 60; my $state = "";
while ($state ne "Z" && time < $until) { if (open my $f, "<", "/proc/$ended/stat") { ($state) = (<$f> // "") =~ /.*\) (\S)/ } $state //= ""; sleep 0.05 if $state ne "Z" }
print "ended child: $state\n"; row("kill ended child, 0" => sub { kill 0, $ended }); row("kill ended child, TERM" => sub { kill TERM => $ended }); waitpid $ended, 0; print "exit status ", $? >> 8, "\n";
row("kill child, waited for" => sub { kill 0, $slow });
`;

const WANT = (ended) => [
  'kill absent, 0: 0 ESRCH',
  'kill absent group, 0: 0 ESRCH',
  'kill absent, TERM: 0 ESRCH',
  'kill absent group, TERM: 0 ESRCH',
  'POSIX::kill absent: 0 ESRCH',
  'kill self, 0: 1',
  'kill self, 99: 0 EINVAL',
  'kill self, 266: 0 EINVAL',
  'caught 0',
  'kill self, USR1: 1',
  'caught 1',
  'kill self and absent, 0: 1',
  'waitpid any, no child: -1 ECHILD',
  'wait, no child: -1 ECHILD',
  'kill child, 0: 1',
  'waitpid any, child running: 0',
  'waitpid child, child running: 0',
  'collected in a loop: right right right',
  'collected in $SIG{CHLD}: 4 5',
  'kill child, TERM: 1',
  'terminated by 15',
  'ended child: Z',
  `kill ended child, 0: ${ended}`,
  `kill ended child, TERM: ${ended}`,
  'exit status 7',
  'kill child, waited for: 0 ESRCH',
];
const OTHER = ['0', 'TERM', 'KILL'].map((sig) => `other user's process, ${sig}: 0 EPERM`);

export default async function (ctx) {
  const { run, assert } = ctx;
  const version = String(ctx.kernel?.version ?? '');
  assert.match(version, /^\d+\.\d+\.\d+/, `the kernel's version: ${version}`);
  const [now, since] = [version, SINCE].map((v) => v.split(/[.-]/).slice(0, 3).reduce((n, part) => n * 1e4 + Number(part), 0));
  const perl = async (args, more = {}) => {
    const r = await run(['perl', '-e', SCRIPT, ...args], { cwd: '/tmp', ...more });
    assert.equal(r.status, 0, `kill: rc=${r.status}\n${r.stdout}${r.stderr}`);
    return r.stdout.trim().split('\n');
  };
  const own = await perl(['own']);
  assert.deepEqual(own, WANT(now >= since ? '1' : '0 ESRCH'), `kill and waitpid on slicc-kernel ${version}: ${own.join('; ')}`);
  await ctx.addUser({ name: 'kim' });
  const started = await run(['bash', '-c', 'rm -f /tmp/kill.pid; perl -e "$1" hold >/tmp/kill.pid & for i in $(seq 300); do [ -s /tmp/kill.pid ] && break; sleep 0.1; done; cat /tmp/kill.pid', 'hold', SCRIPT], { cwd: '/tmp' });
  const pid = Number(started.stdout.trim());
  assert.ok(pid > 1, `${started.stdout}${started.stderr}`);
  const other = await perl(['other', String(pid)], { user: 'kim' });
  assert.deepEqual(other, OTHER, `another user's process: ${other.join('; ')}`);
  const end = await run(['bash', '-c', `kill -KILL ${pid}`], { cwd: '/tmp' });
  assert.equal(end.status, 0, `the refused signals left the process running: ${end.stderr}`);
  console.log('kill returns 0 and sets $! for a missing process, another user\'s process and an unknown signal; waitpid(-1, WNOHANG) returns 0 while a child runs, so a loop and a $SIG{CHLD} handler collect every child');
}
