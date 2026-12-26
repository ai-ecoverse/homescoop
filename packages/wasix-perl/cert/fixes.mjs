const FIXED = [
  { name: 'perl', since: '5.42.3', cves: 'CVE-2026-8376 and CVE-2026-57432' },
  { name: 'Storable', since: '3.37_01', cves: 'CVE-2026-57433' },
];
const MODULES = {
  'Archive::Tar': '3.12',
  CPAN: '2.43',
  'CPAN::Meta::YAML': '0.022',
  'Compress::Raw::Bzip2': '2.218',
  'Compress::Raw::Zlib': '2.222',
  'File::Path': '2.24',
  'HTTP::Tiny': '0.096',
  'IO::Compress': '2.223',
  'JSON::PP': '4.19',
  'Module::Load': '0.40',
  'Net::FTP': '3.19',
  'Pod::Text': 'v6.1.1',
  Socket: '2.041',
  Storable: '3.41',
  'Text::Balanced': '2.08',
};
const VERSIONS = String.raw`
print "perl ", $^V =~ s/^v//r, "\n";
for my $m (@ARGV) { eval "require $m; 1" or die $@; print "$m ", $m->VERSION, "\n" }
print "zlib ", Compress::Raw::Zlib::zlib_version(), "\n";
`;

const ROWS = {
  redirect: {
    code: String.raw`
use strict; use warnings; use IO::Socket::INET; use HTTP::Tiny;
my @listen = map { IO::Socket::INET->new(Listen => 5, LocalAddr => "127.0.0.1") or die "listen: $!" } 1 .. 2;
my @port = map { $_->sockport } @listen;
my @pids;
for my $i (0, 1) {
  my $pid = fork // die "fork: $!";
  if (!$pid) {
    while (my $c = $listen[$i]->accept) {
      my ($path, %h) = (split " ", scalar <$c>)[1];
      while (defined(my $l = <$c>)) { $l =~ s/\r?\n$//; last if $l eq ""; my ($k, $v) = split /: */, $l, 2; $h{lc $k} = $v }
      my $to = $path eq "/away" ? "http://127.0.0.1:$port[1]/seen" : $path eq "/here" ? "/seen" : "";
      my $body = join "|", map { "$_=" . ($h{$_} // "-") } qw(authorization cookie x-other);
      print $c "HTTP/1.1 " . ($to ? "302 Found\r\nLocation: $to" : "200 OK") . "\r\nConnection: close\r\nContent-Length: " . length($body) . "\r\n\r\n$body";
      close $c;
    }
    exit;
  }
  push @pids, $pid;
}
my %headers = (Authorization => "Bearer t", Cookie => "c=1", "X-Other" => "o");
for (["/here"], ["/away"], ["/away", allow_credentialed_redirects => 1]) {
  my ($path, @options) = @$_;
  my $r = HTTP::Tiny->new(timeout => 20, @options)->get("http://127.0.0.1:$port[0]$path", { headers => \%headers });
  print "$path ", scalar(@options) / 2, " $r->{status} $r->{content}\n";
}
kill TERM => @pids; waitpid $_, 0 for @pids;
`,
    want: [
      '/here 0 200 authorization=Bearer t|cookie=c=1|x-other=o',
      '/away 0 200 authorization=-|cookie=-|x-other=o',
      '/away 1 200 authorization=Bearer t|cookie=c=1|x-other=o',
    ],
    what: 'HTTP::Tiny keeps Authorization and Cookie on a redirect to the same server and drops them on one to another',
  },
  downgrade: {
    code: String.raw`
use strict; use warnings; use HTTP::Tiny;
{ package HSHandle; our @asked;
  sub new { my ($c, $scheme) = @_; bless { scheme => $scheme }, $c }
  sub write_request { push @asked, "$_[0]{scheme}:$_[1]{uri}" }
  sub read_response_header { my ($s) = @_; my $to = $s->{scheme} eq "https" ? $asked[-1] =~ /plain/ ? "http://host.example/end" : "https://host.example/end" : ""; $to = "" if $asked[-1] =~ /end/; { status => $to ? 302 : 200, reason => "", headers => { $to ? (location => $to) : () }, protocol => "HTTP/1.1" } }
  sub read_body { 1 } sub connected { 0 } sub close { 1 } }
{ no warnings "redefine"; *HTTP::Tiny::_open_handle = sub { HSHandle->new($_[2]) } }
for (["secure"], ["plain"], ["plain", allow_downgrade => 1]) {
  my ($path, @options) = @$_; @HSHandle::asked = ();
  my $r = HTTP::Tiny->new(@options)->get("https://host.example/$path");
  print "$path ", scalar(@options) / 2, " $r->{status} @HSHandle::asked\n";
}
`,
    want: ['secure 0 200 https:/secure https:/end', 'plain 0 302 https:/plain', 'plain 1 200 https:/plain http:/end'],
    what: 'HTTP::Tiny follows a redirect from https to http only with allow_downgrade',
  },
  tar: {
    code: String.raw`
use strict; use warnings; use Archive::Tar; use Archive::Tar::Constant; use File::Temp "tempdir"; use Cwd;
chdir tempdir(CLEANUP => 1) or die $!;
my $t = Archive::Tar->new;
$t->add_data("d/a.txt", "one\n");
$t->add_data("d/in", "", { type => SYMLINK, linkname => "a.txt" });
$t->add_data("d/copy", "", { type => HARDLINK, linkname => "d/a.txt" });
$t->add_data("d/up", "", { type => SYMLINK, linkname => "../../up.txt" });
$t->add_data("d/abs", "", { type => SYMLINK, linkname => "/tmp/abs.txt" });
$t->write("t.tar.gz", COMPRESS_GZIP) or die $t->error;
$Archive::Tar::WARN = 0;
for my $insecure (0, 1) {
  $Archive::Tar::INSECURE_EXTRACT_MODE = $insecure;
  mkdir "x$insecure" or die $!; chdir "x$insecure" or die $!;
  my $r = Archive::Tar->new("../t.tar.gz") or die Archive::Tar->error;
  $r->extract($_) for sort $r->list_files;
  for (qw(a.txt in copy up abs)) { my $p = "d/$_"; print "$insecure $_ ", -l $p ? "link " . readlink $p : -f $p ? do { open my $f, "<", $p or die $!; "file " . <$f> =~ s/\n//r } : "none", "\n" }
  chdir ".." or die $!;
}
chdir "/";
`,
    want: [
      '0 a.txt file one', '0 in link a.txt', '0 copy file one', '0 up none', '0 abs none',
      '1 a.txt file one', '1 in link a.txt', '1 copy file one', '1 up link ../../up.txt', '1 abs link /tmp/abs.txt',
    ],
    what: 'Archive::Tar extracts files, links inside the archive and hard links as copies, but a link that leaves the directory only with $INSECURE_EXTRACT_MODE',
  },
  compress: {
    code: String.raw`
use strict; use warnings; use Compress::Zlib; use File::Temp "tempdir";
use IO::Compress::Gzip qw(gzip $GzipError); use IO::Uncompress::Gunzip qw(gunzip $GunzipError);
use IO::Compress::Bzip2 qw(bzip2 $Bzip2Error); use IO::Uncompress::Bunzip2 qw(bunzip2 $Bunzip2Error);
use IO::Compress::Zip qw(zip $ZipError); use IO::Uncompress::Unzip qw(unzip $UnzipError);
my $in = join "", map { "line $_ " . $_ * 7919 % 1000 . "\n" } 1 .. 20000;
print "deflate ", uncompress(compress($in, 9)) eq $in ? "same" : "differs", " crc ", sprintf("%08x", crc32("123456789")), "\n";
print "memGzip ", Compress::Zlib::memGunzip(Compress::Zlib::memGzip($in)) eq $in ? "same" : "differs", "\n";
for ([gzip => \&gzip, \&gunzip], [bzip2 => \&bzip2, \&bunzip2], [zip => \&zip, \&unzip]) {
  my ($n, $c, $d) = @$_; my ($z, $o);
  $c->(\$in => \$z) or die $n; $d->(\$z => \$o) or die "un$n";
  print "$n ", $o eq $in ? "same" : "differs", "\n";
}
chdir tempdir(CLEANUP => 1) or die $!;
for my $n (qw(a b)) { open my $f, ">", "$n.txt" or die $!; print $f "$n\n" }
gzip("<*.txt>" => "<#1.gz>") or die $GzipError;
print "glob ", join(" ", sort glob "*.gz"), "\n";
chdir "/";
`,
    want: ['deflate same crc cbf43926', 'memGzip same', 'gzip same', 'bzip2 same', 'zip same', 'glob a.gz b.gz'],
    what: 'the updated compression modules read back what they write',
  },
  ftp: {
    code: String.raw`
use strict; use warnings; use IO::Socket::INET; use Net::FTP;
my $listen = IO::Socket::INET->new(Listen => 5, LocalAddr => "127.0.0.1") or die "listen: $!";
my $pid = fork // die "fork: $!";
if (!$pid) {
  my $c = $listen->accept; $c->autoflush(1); my $data;
  print $c "220 ready\r\n";
  while (my $l = <$c>) {
    my ($cmd) = $l =~ /^(\w+)/;
    if ($cmd eq "PASV") {
      $data = IO::Socket::INET->new(Listen => 1, LocalAddr => "127.0.0.1") or die "data: $!";
      my $p = $data->sockport; print $c "227 Entering Passive Mode (192,0,2,1,", $p >> 8, ",", $p & 255, ")\r\n";
    } elsif ($cmd eq "NLST") {
      print $c "150 list\r\n"; my $d = $data->accept; print $d "a.txt\r\nb.txt\r\n"; close $d; print $c "226 done\r\n";
    } elsif ($cmd eq "QUIT") { print $c "221 bye\r\n"; last }
    else { my %say = (USER => "331 password", PASS => "230 in"); print $c $say{$cmd} // "200 ok", "\r\n" }
  }
  exit;
}
my $ftp = Net::FTP->new("127.0.0.1", Port => $listen->sockport, Passive => 1, Timeout => 20) or die "connect: $@";
$ftp->login("anonymous", "me") or die $ftp->message;
print "list ", join(" ", $ftp->ls), "\n"; $ftp->quit; waitpid $pid, 0;
`,
    want: ['list a.txt b.txt'],
    what: 'Net::FTP takes the data from the server it is connected to, not from the address in the PASV reply',
  },
  modules: {
    code: String.raw`
use strict; use warnings; use File::Temp "tempdir"; use File::Path qw(make_path remove_tree);
use JSON::PP; use Module::Load; use CPAN::Meta::YAML; use Pod::Text; use Text::Balanced qw(extract_bracketed extract_codeblock extract_tagged extract_multiple extract_quotelike);
chdir tempdir(CLEANUP => 1) or die $!;
my @made = make_path("a/b/c", "a/d", { mode => 0750 }); printf "made %s %o", join(",", @made), (stat "a/b")[2] & 07777;
print " removed ", remove_tree("a"), -e "a" ? " left\n" : "\n";
my $json = JSON::PP->new->canonical; my $text = q({"a":[1,2.5,true,null],"b":"\u20ac"});
print "json ", $json->ascii->encode($json->decode($text)), "\n";
load "Text::Abbrev"; autoload "Text::Wrap"; print "load ", join(",", sort keys %{ Text::Abbrev::abbrev("ab") }), " ", defined &wrap ? "wrap" : "none", "\n";
my $yaml = CPAN::Meta::YAML->read_string("---\nname: x\nlist:\n  - one\n  - 'two three'\n"); print "yaml $yaml->[0]{name} $yaml->[0]{list}[1]\n";
my $pod = Pod::Text->new(width => 40); $pod->output_string(\my $out); $pod->parse_string_document("=over 4\n\n=item one\n\nText\n\n=back\n"); print "pod", $out =~ s/\s+/ /gr, "\n";
my @bracket = extract_bracketed("(a (b) c) rest", "()"); my @code = extract_codeblock("{ my \$x = '}'; } rest", "{}"); my @tag = extract_tagged("<b>bold <b>more</b></b> rest");
my @parts = extract_multiple("a 'b c' d", [sub { extract_quotelike($_[0]) }], undef, 0); print "balanced ", join("|", $bracket[0], $code[0], $tag[0], @parts), "\n";
chdir "/";
`,
    want: ['made a,a/b,a/b/c,a/d 750 removed 4', 'json {"a":[1,2.5,true,null],"b":"\\u20ac"}', 'load a,ab wrap', 'yaml x two three', 'pod one Text', 'balanced (a (b) c)|{ my $x = \'}\'; }|<b>bold <b>more</b></b>|a |\'b c\'| d'],
    what: 'the modules that are newer than perl\'s own work',
  },
  alternatives: {
    code: String.raw`
my ($x, $y) = map { join "|", @$_ } ["aaa" .. "mzz"], ["naa" .. "zzz"]; my $re = qr/(?:$x)|(?:$y)/;
my @words = ("aaa" .. "zzz")[map { $_ * 175 } 0 .. 99];
print scalar(grep { /$re/ } @words), " of ", scalar(@words), ", ", scalar(grep { /$re/ } map { uc } @words), " in capitals\n";
`,
    want: ['100 of 100, 0 in capitals'],
    what: 'a pattern that lists every three-letter word matches 100 of them, and none in capitals (CVE-2026-13221)',
  },
  joined: {
    code: String.raw`
use feature "unicode_strings"; my $text = "x" . "\x{e9}\x{20ac}" x 40 . "abc" x 40 . "y";
my $euro = join "", map { "(?:\x{e9}\x{20ac})" } 1 .. 40; my $ascii = "(?:abc){40}";
print $text =~ /x$euro$ascii(y)$/ ? "$1 $-[0] $+[0]" : "none", "\n";
print $text =~ /x$euro$euro/ ? "match" : "none", " ", "AB\x{c9}" =~ /^ab\x{e9}$/i ? "match" : "none", "\n";
`,
    want: ['y 0 202', 'none match'],
    what: 'a pattern of many joined ASCII and wide-character literals matches where it should (the code of CVE-2026-8376)',
  },
  pack: {
    code: String.raw`
my $rows = "(n a4 C/a* x![4])3"; my @in = (1, "ab", "xyz", 2, "cd", "", 3, "efgh", "q" x 200);
my $bytes = pack $rows, @in; my @out = unpack $rows, $bytes;
print length($bytes), " ", join(",", map { s/\0+$//r } @out[0, 1, 2, 3, 4, 5, 6, 7]), " ", length $out[8], "\n";
my $many = pack "(N n)1000", map { ($_, $_ % 7) } 1 .. 1000; my @back = unpack "(N n)1000", $many;
print length($many), " $back[-2] $back[-1] ", scalar(@back), "\n";
print join(",", unpack 'x[N2] a2 X2 a1 @0 n', pack "N2 a2", 65536, 2, "hi"), "\n";
`,
    want: ['228 1,ab,xyz,2,cd,,3,efgh 200', '6000 1000 6 2000', 'hi,h,1'],
    what: 'pack and unpack agree on groups, counts and alignment (the code of CVE-2026-57432)',
  },
  storable: {
    code: String.raw`
use strict; use warnings; use Storable qw(freeze nfreeze thaw dclone store retrieve); use File::Temp "tempdir";
{ package Point; sub new { my $c = shift; bless {@_}, $c } sub sum { $_[0]{x} + $_[0]{y} } }
{ package Hooked; sub STORABLE_freeze { my ($s) = @_; ("v=$s->{v}", [1, 2]) } sub STORABLE_thaw { my ($s, $c, $text, $list) = @_; ($s->{v}) = $text =~ /v=(.*)/; $s->{n} = @$list } }
my $data = { list => [1, -2, 3.5, undef, "\x{20ac}"], point => Point->new(x => 3, y => 4), hook => bless({ v => "h" }, "Hooked") }; $data->{self} = $data;
my $dir = tempdir(CLEANUP => 1); store($data, "$dir/s") or die;
for (thaw(freeze $data), thaw(nfreeze $data), dclone($data), retrieve("$dir/s")) {
  print join(" ", (map { defined ? length > 1 ? $_ : ord > 255 ? "wide" : $_ : "undef" } @{ $_->{list} }), ref $_->{point}, $_->{point}->sum, "$_->{hook}{v}$_->{hook}{n}", $_->{self} == $_ ? "self" : "other"), "\n";
}
`,
    want: Array(4).fill('1 -2 3.5 undef wide Point 7 h2 self'),
    what: 'Storable gives back nested, blessed, hooked and self-referencing data (the module of CVE-2026-57433)',
  },
  strftime: {
    env: { TZ: 'EST5EDT,M3.2.0,M11.1.0' },
    code: String.raw`
use POSIX qw(strftime);
print join(" ", map { strftime("%H:%M %Z", 0, 30, 12, 15, $_, 126) } 0, 6), "\n";
print join(" ", map { strftime("%H:%M %Z %z", localtime($_)) } 1793509200, 1793512800), "\n";
`,
    want: ['12:30 EST 12:30 EDT', '01:00 EDT -0400 01:00 EST -0500'],
    what: 'POSIX::strftime tells the two hours apart when the clock goes back (5.42.1)',
  },
  pairs: {
    code: String.raw`
package P; sub list { a => 1, b => 2 } package main;
for my ($k, $v) (P->list) { print "$k$v " }
my (%h, @got); for my $c (1, 0) { @{ $c ? $h{x} : $h{y} } = (1) } print join(",", map { "$_=" . ref $h{$_} } sort keys %h), "\n";
`,
    want: ['a1 b2 x=ARRAY,y=ARRAY'],
    what: 'a two-variable for loop over a method call compiles, and both branches of ?: autovivify an array (5.42.1)',
  },
};

function atLeast(version, since) {
  const [a, b] = [version, since].map((v) => v.split(/[._]/).map(Number));
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return true;
}

export default async function (ctx) {
  const { run, assert } = ctx;
  const upstream = ctx.installed?.[0]?.homescoop?.upstream;
  assert.match(upstream ?? '', /^5\.\d+\.\d+$/, 'package.json names the upstream version');
  const perl = async (code, args = [], opts = {}) => {
    const r = await run(['perl', '-e', code, ...args], { cwd: '/tmp', ...opts });
    assert.equal(r.status, 0, `rc=${r.status}\n${r.stdout}${r.stderr}`);
    return r;
  };
  const got = (await perl(VERSIONS, Object.keys(MODULES))).stdout.trim().split('\n').join(', ');
  const want = [`perl ${upstream}`, ...Object.entries(MODULES).map((e) => e.join(' ')), 'zlib 1.4'].join(', ');
  const found = Object.fromEntries(got.split(', ').map((entry) => entry.split(' ')));
  const missing = FIXED.filter(({ name, since }) => !atLeast(found[name], since)).map(({ name, cves }) => `${name} ${found[name]} lacks the fix for ${cves}`);
  assert.deepEqual(missing, [], missing.join('; '));
  assert.equal(got, want, `perl and its fixed modules: ${got}`);

  await ctx.addUser({ name: 'cone' });
  for (const user of ['root', 'cone']) {
    for (const [name, row] of Object.entries(ROWS)) {
      const r = await perl(row.code, [], { user, env: row.env ?? {} });
      assert.deepEqual(r.stdout.trim().split('\n').map((l) => l.trim()), row.want, `${name} as ${user}: ${row.what}\n${r.stderr}`);
      assert.equal(r.stderr, '', `${name} as ${user}: no warnings`);
    }
  }
  console.log(`fixes: ${got}; as root and as a user: ${Object.keys(ROWS).join(' ')}`);
}
