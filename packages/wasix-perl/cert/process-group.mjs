const SCRIPT = String.raw`
use strict; use warnings; use POSIX ();
sub row { my ($name, $call) = @_; $! = 0; my $got = $call->(); print "$name: $got", $got eq -1 ? $!{ESRCH} ? " ESRCH" : $!{EINVAL} ? " EINVAL" : $!{ENOTTY} ? " ENOTTY" : $!{EBADF} ? " EBADF" : " $!" : "", "\n" }
my $ours = getpgrp;
row("getpgrp" => sub { $ours > 0 ? "a group" : $ours });
row("getpgrp(0)" => sub { getpgrp(0) == $ours ? "ours" : getpgrp(0) });
row("getpgrp of this process" => sub { my $g = getpgrp $$; $g == $ours ? "ours" : $g });
my $pid = fork // die "fork: $!"; if (!$pid) { sleep 60; POSIX::_exit(0) }
row("getpgrp of a child" => sub { my $g = getpgrp $pid; $g == $ours ? "ours" : $g });
kill KILL => $pid; waitpid $pid, 0;
row("getpgrp of a child, waited for" => sub { getpgrp $pid });
row("getpgrp of a missing process" => sub { getpgrp 900000 });
pipe my $r, my $w;
row("tcgetpgrp of a pipe" => sub { POSIX::tcgetpgrp(fileno $r) });
row("tcgetpgrp of a closed descriptor" => sub { POSIX::tcgetpgrp(200) });
`;
const WANT = [
  'getpgrp: a group',
  'getpgrp(0): ours',
  'getpgrp of this process: ours',
  'getpgrp of a child: ours',
  'getpgrp of a child, waited for: -1 ESRCH',
  'getpgrp of a missing process: -1 ESRCH',
  'tcgetpgrp of a pipe: -1 ENOTTY',
  'tcgetpgrp of a closed descriptor: -1 EBADF',
];

export default async function (ctx) {
  const { run, assert } = ctx;
  const r = await run(['perl', '-e', SCRIPT], { cwd: '/tmp' });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  const got = r.stdout.trimEnd().split('\n');
  assert.deepEqual(got, WANT, `process groups: ${got.join('; ')}`);
  console.log(`process-group: ${WANT.length} rows: getpgrp and POSIX::tcgetpgrp answer as on Linux`);
}
