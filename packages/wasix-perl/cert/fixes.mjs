const MODULES = {
  'Archive::Tar': '3.12',
  'Compress::Raw::Bzip2': '2.218',
  'Compress::Raw::Zlib': '2.222',
  'HTTP::Tiny': '0.096',
  'IO::Compress': '2.223',
  Socket: '2.041',
  Storable: '3.37_01',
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
my $r = Archive::Tar->new("t.tar.gz") or die Archive::Tar->error;
$r->extract($_) for sort $r->list_files;
for (qw(a.txt in copy up abs)) { my $p = "d/$_"; print "$_ ", -l $p ? "link " . readlink $p : -f $p ? do { open my $f, "<", $p or die $!; "file " . <$f> =~ s/\n//r } : "none", "\n" }
chdir "/";
`,
    want: ['a.txt file one', 'in link a.txt', 'copy file one', 'up none', 'abs none'],
    what: 'Archive::Tar extracts files, links inside the archive and hard links as copies, but no link that leaves the directory',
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
  alternatives: {
    code: String.raw`
my ($x, $y) = map { join "|", @$_ } ["aaa" .. "mzz"], ["naa" .. "zzz"]; my $re = qr/(?:$x)|(?:$y)/;
my @words = ("aaa" .. "zzz")[map { $_ * 175 } 0 .. 99];
print scalar(grep { /$re/ } @words), " of ", scalar(@words), ", ", scalar(grep { /$re/ } map { uc } @words), " in capitals\n";
`,
    want: ['100 of 100, 0 in capitals'],
    what: 'a pattern that lists every three-letter word matches 100 of them, and none in capitals (CVE-2026-13221)',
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
  const want = [`perl ${upstream}`, ...Object.entries(MODULES).map((e) => e.join(' ')), 'zlib 1.3.2'].join(', ');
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
