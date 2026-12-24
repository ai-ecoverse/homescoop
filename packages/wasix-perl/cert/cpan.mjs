import { createHash } from 'node:crypto';

const LOCAL_LIB = {
  path: 'H/HA/HAARG/local-lib-2.000029.tar.gz',
  sha256: '8df87a10c14c8e909c5b47c5701e4b8187d519e5251e87c80709b02bb33efdd7',
};
const MIRROR = '/tmp/hs-cpan';
const MAKE_MIRROR = String.raw`
use strict; use warnings; use Archive::Tar; use Digest::SHA; use File::Path "make_path"; use IO::Compress::Gzip "gzip"; use POSIX "strftime";
my $now = strftime "%a, %d %b %Y %H:%M:%S GMT", gmtime;
my ($mirror, $local_lib) = @ARGV;
my @index = (["local::lib", "2.000029", $local_lib]);
{
  my $t = Archive::Tar->new("$mirror/authors/id/$local_lib") or die Archive::Tar->error;
  $t->remove(grep { m{/t/[^/]+\.t$} && !m{/(?:classmethod|stackable|taint-mode)\.t$} } $t->list_files);
  $t->write("$mirror/authors/id/$local_lib", COMPRESS_GZIP) or die $t->error;
}
my %module = (
  HSGreeting => ["1.00", "use strict; use warnings; use HSName; sub hi { 'hi ' . HSName::name() }", { HSName => 0 }],
  HSName => ["1.02", "use strict; use warnings; sub name { 'cpan' }", {}],
  "Text::Abbrev" => ["99.1", "use strict; use warnings; sub abbrev { 'updated' }", {}],
);
for my $m (sort keys %module) {
  my ($version, $code, $needs) = @{ $module{$m} };
  (my $dist = $m) =~ s/::/-/g; (my $file = $m) =~ s{::}{/}g;
  my $top = "$dist-$version";
  my $prereq = join ", ", map { "'$_' => '$needs->{$_}'" } sort keys %$needs;
  my $t = Archive::Tar->new;
  $t->add_data("$top/Makefile.PL", "use ExtUtils::MakeMaker; WriteMakefile(NAME => '$m', VERSION_FROM => 'lib/$file.pm', PREREQ_PM => { $prereq });\n");
  $t->add_data("$top/lib/$file.pm", "package $m;\nour \$VERSION = '$version';\n$code\n1;\n");
  $t->add_data("$top/t/load.t", "use Test::More tests => 1; use_ok('$m');\n");
  $t->add_data("$top/MANIFEST", "MANIFEST\nMakefile.PL\nlib/$file.pm\nt/load.t\n");
  make_path("$mirror/authors/id/H/HS/HSCERT");
  my $path = "H/HS/HSCERT/$top.tar.gz";
  $t->write("$mirror/authors/id/$path", COMPRESS_GZIP) or die $t->error;
  push @index, [$m, $version, $path];
}
make_path("$mirror/modules");
my %files;
for (@index) { my $p = $_->[2]; my ($dir, $f) = $p =~ m{(.*)/(.*)}; $files{$dir}{$f} = { size => -s "$mirror/authors/id/$p", sha256 => Digest::SHA->new(256)->addfile("$mirror/authors/id/$p", "b")->hexdigest } }
for my $dir (keys %files) {
  open my $c, ">", "$mirror/authors/id/$dir/CHECKSUMS" or die $!;
  print $c "\$cksum = {\n", (map { my $f = $files{$dir}{$_}; "'$_' => { 'cpan_path' => '$dir', 'size' => $f->{size}, 'sha256' => '$f->{sha256}' },\n" } sort keys %{ $files{$dir} }), "};\n";
}
my $packages = "File: 02packages.details.txt\nURL: http://www.cpan.org/modules/02packages.details.txt\nDescription: Package names\nColumns: package name, version, path\nIntended-For: Automated fetch routines\nWritten-By: cert/cpan.mjs\nLine-Count: " . @index . "\nLast-Updated: $now\n\n" . join "", map { sprintf "%-30s %8s  %s\n", @$_ } sort { $a->[0] cmp $b->[0] } @index;
my $authors = qq{alias HAARG "HAARG <haarg\@cpan.org>"\nalias HSCERT "HSCERT <hscert\@example.org>"\n};
my $list = "File: 03modlist.data\nDescription: This list is no longer kept, and CPAN clients get an empty one. An empty list is enough.\nModcount: 0\nWritten-By: cert\nDate: $now\n\npackage CPAN::Modulelist;\nsub data { return {} }\n1;\n";
gzip \$packages => "$mirror/modules/02packages.details.txt.gz"; gzip \$list => "$mirror/modules/03modlist.data.gz"; gzip \$authors => "$mirror/authors/01mailrc.txt.gz";
print "mirror ", scalar(@index), "\n";
`;

export default async function (ctx) {
  const { run, assert } = ctx;
  await ctx.addUser({ name: 'cone' });
  const sh = async (command, { user = 'cone', ...opts } = {}) => {
    const r = await run(['bash', '-c', command], { cwd: user === 'root' ? '/root' : '/home/cone', user, ...opts });
    assert.equal(r.status, 0, `${user}: ${command}\nrc=${r.status}\n${r.stdout.slice(-3000)}${r.stderr.slice(-3000)}`);
    return r.stdout.trim();
  };

  const res = await fetch(`https://cpan.metacpan.org/authors/id/${LOCAL_LIB.path}`);
  assert.ok(res.ok, `local::lib from CPAN: HTTP ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  assert.equal(createHash('sha256').update(bytes).digest('hex'), LOCAL_LIB.sha256, 'local::lib from CPAN');
  await sh(`mkdir -p ${MIRROR}/authors/id/${LOCAL_LIB.path.replace(/\/[^/]*$/, '')} && base64 -d > ${MIRROR}/authors/id/${LOCAL_LIB.path}`, { user: 'root', stdin: bytes.toString('base64') });
  const made = await run(['perl', '-e', MAKE_MIRROR, MIRROR, LOCAL_LIB.path], { cwd: '/tmp' });
  assert.equal(made.stdout.trim(), 'mirror 4', `rc=${made.status}\n${made.stderr}`);
  const config = `mkdir -p ~/.cpan/CPAN && echo "\\$CPAN::Config = { urllist => [q[file://${MIRROR}]], pushy_https => 0 }; 1;" > ~/.cpan/CPAN/MyConfig.pm`;
  const env = { PERL_MM_USE_DEFAULT: '1' };

  await sh(config);
  const setup = await sh('cpan -J 2>&1', { env });
  assert.match(setup, /^Installing \/home\/cone\/perl5\/lib\/perl5\/local\/lib\.pm$/m, `the first run sets up local::lib for a normal user\n${setup.slice(-3000)}`);
  assert.match(setup, /^Files=3, Tests=35,[^]*^Result: PASS$/m, `three of local::lib's own test files pass\n${setup.slice(-3000)}`);
  assert.match(setup, /'shell' => .*\/bin\/bash/, 'cpan has a shell although the environment names none');
  const activate = 'eval "$(perl -I ~/perl5/lib/perl5 -Mlocal::lib)"';
  const first = await sh(`${activate}; cpan HSGreeting 2>&1`, { env });
  assert.match(first, /HSCERT\/HSGreeting-1\.00\.tar\.gz\n.* install +-- OK/, `cpan installs a module with its dependency\n${first.slice(-3000)}`);
  assert.equal(await sh(`${activate}; perl -MHSGreeting -e 'print HSGreeting::hi(), " $INC{q(HSGreeting.pm)}"'`), 'hi cpan /home/cone/perl5/lib/perl5/HSGreeting.pm', 'the module loads with local::lib\'s environment');
  assert.equal(await sh('perl -I ~/perl5/lib/perl5 -Mlocal::lib -MHSGreeting -e \'print HSGreeting::hi()\''), 'hi cpan', 'and with use local::lib');
  await sh(`${activate}; cpan Text::Abbrev`, { env });
  assert.equal(await sh(`${activate}; perl -MText::Abbrev -e 'print Text::Abbrev->VERSION, " $INC{q(Text/Abbrev.pm)}"'`), '99.1 /home/cone/perl5/lib/perl5/Text/Abbrev.pm', 'a core module that cpan updated is the one that loads');

  console.log('cpan: a normal user installs a module, its dependency and an updated core module through local::lib into ~/perl5');
}
