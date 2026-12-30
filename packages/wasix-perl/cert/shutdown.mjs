const SCRIPT = String.raw`
use strict; use warnings; use Socket; use IO::Socket; use Errno;
$| = 1; $SIG{PIPE} = "IGNORE";
sub inet { socket my $s, PF_INET, SOCK_STREAM, 0 or die; bind $s, pack_sockaddr_in(0, INADDR_LOOPBACK) or die "bind: $!"; listen $s, 1; socket my $c, PF_INET, SOCK_STREAM, 0 or die; connect $c, getsockname $s or die "connect: $!"; accept my $a, $s or die; ($a, $c) }
sub unix { unlink "shut.sock"; socket my $s, PF_UNIX, SOCK_STREAM, 0 or die; bind $s, pack_sockaddr_un("shut.sock") or die "bind: $!"; listen $s, 1; socket my $c, PF_UNIX, SOCK_STREAM, 0 or die; connect $c, pack_sockaddr_un("shut.sock") or die; accept my $a, $s or die; unlink "shut.sock"; ($a, $c) }
sub pair { socketpair my $a, my $b, PF_UNIX, SOCK_STREAM, 0 or die; ($a, $b) }
sub within { my $call = shift; my $got = eval { local $SIG{ALRM} = sub { die "waits\n" }; alarm 3; my $r = $call->(); alarm 0; $r }; alarm 0; $got // ($@ || "undef\n") =~ s/\n//r }
sub next_read { my ($s, $how) = @_; within(sub { my $b = ""; my $r = $how eq "recv" ? recv($s, $b, 99, 0) : sysread($s, $b, 99); defined $r ? length $b ? $b : "end" : "error" }) }
sub sent { my $s = shift; defined(syswrite $s, "more") ? "sent" : $!{EPIPE} ? "EPIPE" : "error $!" }

print "constants: ", join(" ", SHUT_RD, SHUT_WR, SHUT_RDWR), "\n";
for (["inet", \&inet], ["unix", \&unix], ["pair", \&pair]) {
  my ($name, $make) = @$_;
  for my $read ("sysread", "recv") {
    my ($a, $b) = $make->(); syswrite $a, "data";
    print "$name, 1, $read: ", shutdown($a, 1) ? 1 : "0 $!", " ", next_read($b, $read), " ", next_read($b, $read), ", more ", sent($a), ", back ", syswrite($b, "reply") && next_read($a, $read), "\n";
  }
  my ($a, $b) = $make->();
  print "$name, 0: ", shutdown($a, 0) ? 1 : "0 $!", " ", next_read($a, "sysread"), ", ", sent($a), " ", next_read($b, "sysread"), "\n";
  ($a, $b) = $make->();
  print "$name, 2: ", shutdown($a, 2) ? 1 : "0 $!", " ", next_read($a, "sysread"), " ", next_read($b, "sysread"), ", more ", sent($a), "\n";
}
for my $how (SHUT_WR, 1) { my ($a, $b) = IO::Socket->socketpair(PF_UNIX, SOCK_STREAM, 0); print "IO::Socket, $how: ", $a->shutdown($how) ? 1 : 0, " ", next_read($b, "sysread"), "\n" }
for my $how (3, -1) { my ($a, $b) = pair(); $! = 0; print "$how: ", shutdown($a, $how) || 0, $!{EINVAL} ? " EINVAL" : " $!", ", ", sent($a), " ", next_read($b, "sysread"), "\n" }
socket my $s, PF_INET, SOCK_STREAM, 0 or die; $! = 0; print "not connected: ", shutdown($s, 1) || 0, $!{ENOTCONN} ? " ENOTCONN" : " $!", "\n";

my ($server, $client) = inet(); my $pid = fork // die "fork: $!";
if (!$pid) { close $client; my $all = ""; while (sysread $server, my $b, 1000) { $all .= $b } syswrite $server, length $all; exit 0 }
close $server; my $data = "x" x 200000; my $at = 0; while ($at < length $data) { $at += syswrite($client, $data, 65536, $at) // die "write: $!" }
shutdown $client, 1; print "request and reply: ", next_read($client, "sysread"), "\n"; kill KILL => $pid; waitpid $pid, 0;
`;
const WANT = [
  'constants: 0 1 2',
  ...['inet', 'unix', 'pair'].flatMap((name) => [
    ...['sysread', 'recv'].map((read) => `${name}, 1, ${read}: 1 data end, more EPIPE, back reply`),
    `${name}, 0: 1 end, sent more`,
    `${name}, 2: 1 end end, more EPIPE`,
  ]),
  'IO::Socket, 1: 1 end',
  'IO::Socket, 1: 1 end',
  '3: 0 EINVAL, sent more',
  '-1: 0 EINVAL, sent more',
  'not connected: 0 ENOTCONN',
  'request and reply: 200000',
];

export default async function (ctx) {
  const { run, assert } = ctx;
  const r = await run(['perl', '-e', SCRIPT], { cwd: '/tmp' });
  const got = r.stdout.trimEnd().split('\n');
  assert.deepEqual(got, WANT, `shutdown: ${got.join('; ')} ${r.stderr}`);
  assert.equal(r.status, 0, r.stderr);
  console.log(`shutdown: ${WANT.length} rows: 0, 1 and 2 close reading, writing and both, for TCP, Unix sockets and pairs; a client that stops writing gets the reply`);
}
