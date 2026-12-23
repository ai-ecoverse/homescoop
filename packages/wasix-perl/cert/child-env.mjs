const CODE = String.raw`
use strict; use warnings;
$| = 1;
$ENV{HS_SET} = "new"; $ENV{HS_CHANGED} = "after"; delete $ENV{HS_GONE};
my $show = 'echo "$HS_SET,$HS_CHANGED,${'$'}{HS_GONE-unset},$HS_KEPT"';
my $list = 'print join(",", map { $ENV{$_} // "unset" } qw(HS_SET HS_CHANGED HS_GONE HS_KEPT)), "\n"';
sub row { my ($name, $out) = @_; chomp $out; print "$name $out\n" }
sub piped { my ($mode, @command) = @_; open my $f, $mode, @command or die "open: $!"; my $out = join "", <$f>; close $f; $out }
sub forked { my $pid = open(my $f, "-|") // die "fork: $!"; if (!$pid) { exec @_; die "exec: $!" } my $out = join "", <$f>; close $f; $out }
row("backticks:", ` + '`$show; true`' + String.raw`);
row("open-string:", piped("-|", "$show; true"));
row("open-list:", piped("-|", $^X, "-e", $list));
row("exec-string:", forked("$show; true"));
row("exec-list:", forked($^X, "-e", $list));
print "system-string: "; system "$show | cat";
print "system-list: "; system $^X, "-e", $list;
{ local $ENV{HS_SET} = "inner"; row("local:", ` + '`$show; true`' + String.raw`) }
row("restored:", ` + '`$show; true`' + String.raw`);
for my $left (0, 1) {
  %ENV = $left ? (HS_ONE => "one") : ();
  my $all = 'print join(",", grep { /^HS_/ } sort keys %ENV) || "none", "\n"';
  my $some = 'echo "$HS_ONE,$HS_SET,$HS_CHANGED,$HS_KEPT"';
  my $name = $left ? "one-left" : "emptied";
  print "$name-system-list: "; system $^X, "-e", $all;
  row("$name-exec-list:", forked($^X, "-e", $all));
  row("$name-open-list:", piped("-|", $^X, "-e", $all));
  print "$name-system-string: "; system "$some; true";
  row("$name-backticks:", ` + '`$some; true`' + String.raw`);
}
`;

export default async function (ctx) {
  const { run, assert } = ctx;
  await ctx.addUser({ name: 'cone' });
  const seen = 'new,after,unset,kept';
  const want = ['backticks:', 'open-string:', 'open-list:', 'exec-string:', 'exec-list:', 'system-string:', 'system-list:'].map((n) => `${n} ${seen}`);
  want.push('local: inner,after,unset,kept', `restored: ${seen}`);
  want.push('emptied-system-list: none', 'emptied-exec-list: none', 'emptied-open-list: none', 'emptied-system-string: ,,,', 'emptied-backticks: ,,,');
  want.push('one-left-system-list: HS_ONE', 'one-left-exec-list: HS_ONE', 'one-left-open-list: HS_ONE', 'one-left-system-string: one,,,', 'one-left-backticks: one,,,');
  for (const user of ['root', 'cone']) {
    const r = await run(['perl', '-e', CODE], { cwd: '/tmp', user, env: { HS_CHANGED: 'before', HS_GONE: 'here', HS_KEPT: 'kept' } });
    assert.equal(r.status, 0, `${user}: rc=${r.status}\n${r.stdout}${r.stderr}`);
    assert.deepEqual(r.stdout.trim().split('\n'), want, `${user}: a child sees what the script changed in %ENV, through a shell or not\n${r.stderr}`);
  }
  console.log('child-env: %ENV changes reach backticks, open, exec and system, with and without a shell');
}
