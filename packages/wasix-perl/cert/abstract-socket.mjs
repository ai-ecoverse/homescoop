const SINCE = '1.227.0';
const SCRIPT = String.raw`
use strict; use warnings; use Socket; use IO::Socket::UNIX; use Errno;
$| = 1; my $base = "\0perl/$$";
sub show { my $v = shift // return "undef"; my $at = index $v, $base; $v = "NAME" . substr $v, length $base if $at == 0; $v =~ s/([^ -~])/sprintf "\\%d", ord $1/ge; $v }
sub row { my ($name, $call) = @_; $! = 0; my @got = eval { $call->() }; my $why = $@ ? "died: $@" : ""; my ($error) = grep { $!{$_} } qw(EINVAL ECONNREFUSED EADDRINUSE); $why =~ s/ at \S+ line.*//s; print "$name: ", $why || join(" ", map { show($_) } @got), $error && !$why && !$got[0] ? " $error" : "", "\n" }
sub unix { socket my $s, PF_UNIX, shift, 0 or die "socket: $!"; $s }
sub named { my $a = shift; (length($a) - 2 - length $base, unpack_sockaddr_un($a)) }
my $name = "$base\0tail";

row("pack and unpack" => sub { named(pack_sockaddr_un($name)) });
row("unpack 108 bytes" => sub { my $long = "\0" . "x" x 107; unpack_sockaddr_un(pack_sockaddr_un($long)) eq $long ? "same" : "differs" });
row("unpack a path" => sub { unpack_sockaddr_un(pack_sockaddr_un("/tmp/perl.sock")) });
row("unpack an unnamed address" => sub { length unpack_sockaddr_un(pack "S", AF_UNIX) });
row("connect, nobody there" => sub { connect(unix(SOCK_STREAM), pack_sockaddr_un($name)) || 0 });
my $server = unix(SOCK_STREAM);
row("bind" => sub { bind($server, pack_sockaddr_un($name)) || 0 });
row("listen" => sub { listen($server, 5) || 0 });
row("getsockname" => sub { named(getsockname $server) });
row("bind again" => sub { bind(unix(SOCK_STREAM), pack_sockaddr_un($name)) || 0 });
row("connect to a prefix" => sub { connect(unix(SOCK_STREAM), pack_sockaddr_un($base)) || 0 });
my $client = unix(SOCK_STREAM);
row("connect" => sub { connect($client, pack_sockaddr_un($name)) || 0 });
row("getpeername" => sub { named(getpeername($client) // die "none\n") });
row("a line" => sub { accept my $c, $server or die "accept\n"; syswrite $client, "hello\n"; my $line = <$c>; chomp $line; $line });
my ($one, $two) = map { unix(SOCK_DGRAM) } 1, 2;
row("datagrams" => sub { bind($one, pack_sockaddr_un("$base.1")) && bind($two, pack_sockaddr_un("$base.2")) or return 0; send $one, "hi", 0, pack_sockaddr_un("$base.2") or die "send\n"; my $from = recv $two, my $got, 9, 0; ($got, "from", (named($from))[1]) });
my $io = IO::Socket::UNIX->new(Local => "$base\0io", Listen => 1);
row("IO::Socket::UNIX, listen" => sub { $io ? $io->hostpath : 0 });
my $peer = IO::Socket::UNIX->new(Peer => "$base\0io");
row("IO::Socket::UNIX, connect" => sub { $peer ? $peer->peerpath : 0 });
row("IO::Socket::UNIX, a line" => sub { my $c = ($io // die "no listener\n")->accept; print $peer "hi\n"; $peer->flush; my $line = <$c>; chomp $line; ($line, "at", $c->hostpath) });
close $server; row("connect after close" => sub { connect(unix(SOCK_STREAM), pack_sockaddr_un($name)) || 0 });
opendir my $dir, "." or die; print "files left: ", scalar(grep { /perl|\@|\0/ } readdir $dir), "\n";
`;
const NAMES = ['pack and unpack: 5 NAME\\0tail', 'unpack 108 bytes: same', 'unpack a path: /tmp/perl.sock', 'unpack an unnamed address: 0', 'connect, nobody there: 0 ECONNREFUSED'];
const WANT = [
  ...NAMES,
  'bind: 1',
  'listen: 1',
  'getsockname: 5 NAME\\0tail',
  'bind again: 0 EADDRINUSE',
  'connect to a prefix: 0 ECONNREFUSED',
  'connect: 1',
  'getpeername: 5 NAME\\0tail',
  'a line: hello',
  'datagrams: hi from NAME.1',
  'IO::Socket::UNIX, listen: NAME\\0io',
  'IO::Socket::UNIX, connect: NAME\\0io',
  'IO::Socket::UNIX, a line: hi at NAME\\0io',
  'connect after close: 0 ECONNREFUSED',
  'files left: 0',
];

export default async function (ctx) {
  const { run, assert, native } = ctx;
  const version = String(ctx.kernel?.version ?? '');
  if (!native) assert.match(version, /^\d+\.\d+\.\d+/, `the kernel's version: ${version}`);
  const [now, since] = [version, SINCE].map((v) => v.split(/[.-]/).slice(0, 3).reduce((n, part) => n * 1e4 + Number(part), 0));
  const made = await run(['bash', '-c', 'rm -rf abstract && mkdir abstract'], { cwd: '/tmp' });
  assert.equal(made.status, 0, made.stderr);
  const r = await run(['bash', '-c', 'cd abstract && ulimit -t 60 && perl -e "$1"', 'abstract', SCRIPT], { cwd: '/tmp' });
  const got = r.stdout.trimEnd().split('\n');
  if (native || now >= since) {
    assert.deepEqual(got, WANT, `abstract sockets: ${got.join('; ')} ${r.stderr}`);
    assert.equal(r.status, 0, r.stderr);
    console.log(`abstract-socket: ${WANT.length} rows: Socket and IO::Socket::UNIX bind, connect and name sockets without a file`);
    return;
  }
  assert.deepEqual(got.slice(0, NAMES.length + 1), [...NAMES, 'bind: 0 EINVAL'], `abstract sockets on slicc-kernel ${version}: ${got.join('; ')} ${r.stderr}`);
  assert.equal(got.at(-1), 'files left: 0', r.stdout);
  console.log(`abstract-socket: slicc-kernel ${version} has none: bind is EINVAL, and no file is left`);
}
