const VERSION = '3.19';
const FILES = ['Cmd', 'Config', 'Domain', 'FTP', 'FTP/A', 'FTP/E', 'FTP/I', 'FTP/L', 'FTP/dataconn', 'NNTP', 'Netrc', 'POP3', 'SMTP', 'Time'];

const VERSIONS = String.raw`
use strict; use warnings; use File::Find;
my %at; find({ no_chdir => 1, wanted => sub { push @{ $at{$1} }, $_ if m{/Net/((?:FTP/)?\w+)\.pm$} } }, grep { -d } @INC);
for my $m (@ARGV) {
  open my $f, "<", $at{$m}[0] or die "$m: $!"; my ($v) = join("", <$f>) =~ /^our \$VERSION = ["']([\d.]+)/m;
  print "$m $v ", scalar @{ $at{$m} }, "\n";
}
`;

const TLS = String.raw`
BEGIN {
  package IO::Socket::SSL; our $VERSION = "2.090"; $INC{"IO/Socket/SSL.pm"} = "cert"; require IO::Socket::INET; our @ISA = "IO::Socket::INET"; our ($SSL_ERROR, $works) = ("no", 1);
  sub can_ipv6 { "" } sub can_client_sni { 1 } sub errstr { "no" }
  sub configure { my ($s, $a) = @_; delete @$a{ grep /^SSL_/, keys %$a }; $s->SUPER::configure($a) }
  sub is_SSL { *{ $_[0] }->{tls} } sub stop_SSL { delete *{ $_[0] }->{tls}; 1 }
  sub connect_SSL { my ($s) = @_; if (!$works) { $s->close; return } *$s->{tls} = 1; $s }
  sub start_SSL { my ($c, $s) = @_; return if !$works; bless $s, $c; *$s->{tls} = 1; $s }
  package IO::Socket::SSL::SSL_Context; sub new { bless {}, shift }
}
`;

const SERVER = String.raw`
use strict; use warnings; use IO::Socket::INET;
sub serve { my ($say, $talk, $port) = @_;
  my $listen = IO::Socket::INET->new(Listen => 5, LocalAddr => "127.0.0.1", ReuseAddr => 1, $port ? (LocalPort => $port) : ()) or die "listen: $!";
  pipe my $read, my $write or die $!; my $pid = fork // die "fork: $!";
  if (!$pid) {
    close $read; my $c = $listen->accept; $c->autoflush(1); my @seen; print $c "$say\r\n";
    while (defined(my $l = <$c>)) { $l =~ s/\r?\n$//; push @seen, $l; my $r = $talk->($l, $c); print $c "$r\r\n" if defined $r; last if $l eq "QUIT" }
    print $write join("|", @seen); close $write; exit;
  }
  close $write; my $p = $listen->sockport; close $listen;
  return ($p, sub { local $/; my $all = <$read>; waitpid $pid, 0; $all });
}
`;

const SMTP = String.raw`
my $body; my $smtp_talk = sub { my ($l) = @_;
  if ($body) { return undef if $l ne "."; $body = 0; return "250 queued" }
  if ($l eq "DATA") { $body = 1; return "354 go on" }
  return $l =~ /^EHLO/ ? "250-mail.test\r\n250-STARTTLS\r\n250 8BITMIME" : $l eq "STARTTLS" ? "220 ready" : $l eq "QUIT" ? "221 bye" : "250 ok";
};
sub send_mail { my ($s, $from, @to) = @_; ($s->mail($from) and $s->to(@to) and $s->data("Subject: hi\n\nText\n.dot\n")) ? "sent" : "refused " . $s->code }
`;
const POP3 = String.raw`
my $pop3_talk = sub { my ($l) = @_;
  $l eq "LIST" ? "+OK\r\n1 14\r\n2 9\r\n." : $l =~ /^RETR/ ? "+OK\r\nSubject: hi\r\n\r\nText\r\n." : $l =~ /^PASS/ ? "+OK 2 messages" : "+OK" };
sub read_mail { my ($p) = @_; my $n = $p->login("me", "word"); return "no login" if !defined $n; my $l = $p->list; "$n messages " . join(",", map { "$_:$l->{$_}" } sort keys %$l) . " " . join("", @{ $p->get(1) }) =~ s/\r?\n/~/gr }
`;
const FTP = String.raw`
use Socket; my $prot = "200 ok"; my $data; my %files = ("a.txt" => "one\r\ntwo\r\n");
my $ftp_talk = sub { my ($l, $c) = @_; my ($cmd, $arg) = split " ", $l, 2;
  if ($cmd eq "PASV") {
    $data = IO::Socket::INET->new(Listen => 1, LocalAddr => "127.0.0.1") or die "data: $!"; my $p = $data->sockport;
    return "227 Entering Passive Mode (127,0,0,1," . ($p >> 8) . "," . ($p & 255) . ")";
  }
  if ($cmd =~ /^(?:NLST|RETR|STOR)$/) {
    print $c "150 data\r\n"; my $d = $data->accept;
    if ($cmd eq "STOR") { local $/; $files{$arg} = <$d> } else { print $d $cmd eq "NLST" ? join("", map { "$_\r\n" } sort keys %files) : $files{$arg} }
    close $d; return "226 done";
  }
  return { USER => "331 password", PASS => "230 in", QUIT => "221 bye", AUTH => "234 go on", PROT => $prot }->{$cmd} // "200 ok";
};
sub use_ftp { my ($f) = @_; $f->login("me", 'me@example.org') or return "no login"; my $text = "three\n";
  open my $in, "<", \$text or die $!; $f->put($in, "b.txt") or return "no put"; open my $out, ">", \my $got or die $!; $f->get("a.txt", $out) or return "no get"; join(" ", $f->ls) . " " . $got =~ s/\n/~/gr }
`;

const TALKED = (tls) => `EHLO me.test|${tls ? 'STARTTLS|EHLO me.test|' : ''}MAIL FROM:<a@example.org>|RCPT TO:<b@example.org>|RCPT TO:<c@example.org>|DATA|Subject: hi||Text|..dot|.|QUIT`;
const ROWS = {
  smtp: {
    code: `${SERVER}${SMTP}use Net::SMTP;
my ($port, $seen) = serve("220 mail.test ESMTP", $smtp_talk);
my $s = Net::SMTP->new("127.0.0.1", Port => $port, Hello => "me.test", Timeout => 20) or die "connect: $@";
print send_mail($s, 'a@example.org', 'Bea <b@example.org>', ' c@example.org '), "\\n"; $s->quit; print $seen->(), "\\n";`,
    want: ['sent', TALKED(false)],
    what: 'Net::SMTP sends a mail to two people',
  },
  address: {
    code: `${SERVER}${SMTP}use Net::SMTP;
my ($port, $seen) = serve("220 mail.test ESMTP", $smtp_talk);
my $s = Net::SMTP->new("127.0.0.1", Port => $port, Hello => "me.test", Timeout => 20) or die "connect: $@";
print send_mail($s, 'a@example.org>', 'b@example.org'), "\\n"; $s->quit; print $seen->(), "\\n";`,
    want: ['refused 553', 'EHLO me.test|QUIT'],
    what: 'Net::SMTP refuses an address with a stray > and sends nothing for it',
  },
  pop3: {
    code: `${SERVER}${POP3}use Net::POP3;
my ($port, $seen) = serve("+OK ready", $pop3_talk);
my $p = Net::POP3->new("127.0.0.1", Port => $port, Timeout => 20) or die "connect: $@";
print read_mail($p), "\\n"; $p->quit; print $seen->(), "\\n";`,
    want: ['2 messages 1:14,2:9 Subject: hi~~Text~', 'USER me|PASS word|LIST|RETR 1|QUIT'],
    what: 'Net::POP3 logs in, lists the mails and reads one',
  },
  ftp: {
    code: `${SERVER}${FTP}use Net::FTP;
my ($port, $seen) = serve("220 ready", $ftp_talk);
my $f = Net::FTP->new("127.0.0.1", Port => $port, Passive => 1, Timeout => 20) or die "connect: $@";
print use_ftp($f), "\\n"; $f->quit; my $all = $seen->(); print $all =~ /STOR b.txt.*RETR a.txt.*NLST/ ? "in order" : $all, "\\n";`,
    want: ['a.txt b.txt one~two~', 'in order'],
    what: 'Net::FTP logs in, puts, gets and lists files',
  },
  notls: {
    code: 'use Net::SMTP; use Net::POP3; use Net::FTP; use Net::NNTP; print join(" ", map { $_->can_ssl ? "tls" : "none" } qw(Net::SMTP Net::POP3 Net::FTP Net::NNTP)), "\\n";',
    want: ['none none none none'],
    what: 'the package brings no TLS for these modules',
  },
  tls: {
    code: `${TLS}${SERVER}${SMTP}${POP3}${FTP}use Net::SMTP; use Net::POP3; use Net::FTP;
{ my ($port, $seen) = serve("220 mail.test ESMTP", $smtp_talk); my $s = Net::SMTP->new("127.0.0.1", Port => $port, Hello => "me.test", Timeout => 20) or die $@;
  print $s->starttls ? "smtp tls " : "smtp none ", send_mail($s, 'a@example.org', 'b@example.org', 'c@example.org'), "\\n"; $s->quit; print $seen->(), "\\n" }
{ my ($port, $seen) = serve("+OK ready", $pop3_talk); my $p = Net::POP3->new("127.0.0.1", Port => $port, Timeout => 20) or die $@;
  print $p->starttls ? "pop3 tls " : "pop3 none ", read_mail($p), "\\n"; $p->quit; $seen->() }
{ my ($port, $seen) = serve("220 ready", $ftp_talk); my $f = Net::FTP->new("127.0.0.1", Port => $port, Passive => 1, Timeout => 20) or die $@;
  print $f->starttls ? "ftp tls " : "ftp none ", use_ftp($f), "\\n"; $f->quit; $seen->() }`,
    want: ['smtp tls sent', TALKED(true), 'pop3 tls 2 messages 1:14,2:9 Subject: hi~~Text~', 'ftp tls a.txt b.txt one~two~'],
    what: 'after starttls the three modules work as before',
  },
  failed: {
    code: `${TLS}${SERVER}${SMTP}${POP3}${FTP}use Net::SMTP; use Net::POP3; use Net::FTP; use Net::NNTP;
$IO::Socket::SSL::works = 0;
sub state { my ($name, $o, $seen) = @_; print "$name ", $o->starttls ? "tls" : "false", " ", defined fileno($o) ? "open" : "closed", "\\n"; close $o if defined fileno $o; $seen->() }
{ my ($port, $seen) = serve("220 mail.test ESMTP", $smtp_talk); state(smtp => Net::SMTP->new("127.0.0.1", Port => $port, Timeout => 20), $seen) }
{ my ($port, $seen) = serve("+OK ready", $pop3_talk); state(pop3 => Net::POP3->new("127.0.0.1", Port => $port, Timeout => 20), $seen) }
{ my ($port, $seen) = serve("200 ready", sub { $_[0] eq "STARTTLS" ? "382 go on" : "200 ok" }); state(nntp => Net::NNTP->new("127.0.0.1", Port => $port, Timeout => 20, Reader => 0), $seen) }
{ my ($port, $seen) = serve("220 ready", $ftp_talk); state(ftp => Net::FTP->new("127.0.0.1", Port => $port, Timeout => 20), $seen) }
$IO::Socket::SSL::works = 1; $prot = "534 no";
{ my ($port, $seen) = serve("220 ready", $ftp_talk); state("ftp data" => Net::FTP->new("127.0.0.1", Port => $port, Timeout => 20), $seen) }`,
    want: ['smtp false closed', 'pop3 false closed', 'nntp false closed', 'ftp false closed', 'ftp data false open'],
    what: 'starttls returns false and closes the connection when TLS does not start, and Net::FTP\'s returns false when the server does not protect the data connections',
  },
  config: {
    code: String.raw`
use strict; use warnings; my $home = (getpwuid $>)[7]; my $file = "$home/.libnetrc"; open my $f, ">", $file or die "$file: $!"; print $f "{ nntp_hosts => ['news.test'], ftp_int_passive => 1 }\n"; close $f;
require Net::Config; print "@{ $Net::Config::NetConfig{nntp_hosts} } $Net::Config::NetConfig{ftp_int_passive}\n"; unlink $file;
`,
    want: ['news.test 1'],
    what: 'Net::Config reads the user\'s ~/.libnetrc',
  },
};
const CPAN = `${SERVER}${FTP}use CPAN; use CPAN::FTP; use Net::FTP;
my $dir = "/tmp/hs-libnet"; mkdir $dir; chdir $dir or die $!;
my ($port, $seen) = serve("220 ready", $ftp_talk, 21);
print CPAN::FTP->ftp_get("127.0.0.1", "/", "a.txt", "$dir/a.txt") ? "got " : "nothing ", -s "$dir/a.txt" // "no file", " Net::FTP ", Net::FTP->VERSION, "\\n"; $seen->();`;

export default async function (ctx) {
  const { assert } = ctx;
  const perl = async (code, args = [], opts = {}) => {
    const r = await ctx.run(['perl', '-e', code, ...args], { cwd: '/tmp', ...opts });
    assert.equal(r.status, 0, `rc=${r.status}\n${r.stdout}${r.stderr}`);
    return r;
  };
  const found = (await perl(VERSIONS, FILES)).stdout.trim().split('\n');
  assert.equal(found.join(', '), FILES.map((f) => `${f} ${VERSION} 1`).join(', '), `the files of libnet, each once: ${found.join(', ')}`);

  await ctx.addUser({ name: 'cone' });
  for (const user of ['root', 'cone']) {
    for (const [name, row] of Object.entries(ROWS)) {
      const r = await perl(row.code, [], { user });
      assert.deepEqual(r.stdout.trim().split('\n'), row.want, `${name} as ${user}: ${row.what}\n${r.stderr}`);
      assert.equal(r.stderr, '', `${name} as ${user}: no warnings`);
    }
  }
  const cpan = await perl(CPAN);
  assert.match(cpan.stdout, new RegExp(`got 10 Net::FTP ${VERSION.replace('.', '\\.')}$`, 'm'), `cpan's own FTP client fetches a file with this Net::FTP\n${cpan.stdout}${cpan.stderr}`);
  console.log(`libnet ${VERSION}: every file once; as root and as a user: ${Object.keys(ROWS).join(' ')}; cpan's own FTP client fetches a file`);
}
