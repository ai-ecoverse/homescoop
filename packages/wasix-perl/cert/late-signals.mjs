const SETUP = String.raw`
use strict; use warnings; use POSIX (); use Fcntl qw(:flock); use Socket; use Time::HiRes qw(time);
$| = 1;
sub on { my ($sig, $do, $flags, $mask, $safe) = @_; my $a = POSIX::SigAction->new($do, $mask // POSIX::SigSet->new, $flags // 0); $a->safe(1) if $safe; POSIX::sigaction($sig, $a) or die "sigaction: $!"; $a }
sub timeout { my ($what, $wait) = @_;
  on(POSIX::SIGALRM(), sub { die "timeout\n" }); my $start = time;
  my $done = eval { alarm 1; $wait->(); 1 }; my $why = $@; alarm 0;
  my $took = time - $start; print "$what: ", $done ? "not interrupted" : $why eq "timeout\n" ? "timeout" : "died: $why", $took > 0.8 && $took < 5 ? " in time" : sprintf(" after %.1f s", $took), "\n" }
sub child { my $do = shift; my $pid = fork // die "fork: $!"; if (!$pid) { $do->(); POSIX::_exit(0) } $pid }
`;

const ROWS = {
  sigaction: [`on(POSIX::SIGUSR1(), sub { print "handler @_\\n" }); kill USR1 => $$; print "end\\n"`, 'handler USR1|end'],
  'sigaction, by name': [`sub named { print "handler @_\\n" } on(POSIX::SIGUSR1(), "main::named"); kill USR1 => $$; print "end\\n"`, 'handler USR1|end'],
  'sigaction, safe': [`on(POSIX::SIGUSR1(), sub { print "handler @_\\n" }, 0, undef, 1); kill USR1 => $$; print "end\\n"`, 'handler USR1|end'],
  'sigaction, die': [`on(POSIX::SIGUSR1(), sub { die "from the handler\\n" }); for (1, 2) { eval { kill USR1 => $$; 1 } or print "caught $@" } print "end\\n"`, 'caught from the handler|caught from the handler|end'],
  'safe reads back': [`my $old = POSIX::SigAction->new; for my $safe (0, 1) { my $a = on(POSIX::SIGUSR1(), sub {}, 0, undef, $safe); POSIX::sigaction(POSIX::SIGUSR1(), undef, $old); print 0 + $a->safe, 0 + !!$old->safe, "\\n" }`, '00|11'],
  SEGV: [`$SIG{SEGV} = sub { print "handler @_\\n" }; kill SEGV => $$; print "end\\n"`, 'handler SEGV|end'],
  BUS: [`$SIG{BUS} = sub { print "handler @_\\n" }; kill BUS => $$; print "end\\n"`, 'handler BUS|end'],
  ILL: [`$SIG{ILL} = sub { print "handler @_\\n" }; kill ILL => $$; print "end\\n"`, 'handler ILL|end'],
  FPE: [`$SIG{FPE} = sub { die "caught @_\\n" }; eval { kill FPE => $$; 1 } or print $@; print "end\\n"`, 'caught FPE|end'],
  'PERL_SIGNALS=unsafe': [`$SIG{USR1} = sub { print "handler @_\\n" }; $SIG{USR2} = sub { die "caught @_\\n" }; kill USR1 => $$; eval { kill USR2 => $$; 1 } or print $@; print "end\\n"`, 'handler USR1|caught USR2|end', { PERL_SIGNALS: 'unsafe' }],
  'busy loop': [`my $n = 0; on(POSIX::SIGALRM(), sub { $n++ }); alarm 1; 1 until $n; print "end\\n"`, 'end'],
  'SA_SIGINFO': [`on(POSIX::SIGUSR1(), sub { my ($name, $info, $raw) = @_; print "$name signo $info->{signo} ", $info->{code} == POSIX::SI_USER() ? "SI_USER" : "code $info->{code}", " pid ", $info->{pid} == $$ ? "ours" : $info->{pid}, " uid ", $info->{uid} == $< ? "ours" : $info->{uid}, " raw ", length($raw) > 0 ? "yes" : "no", "\\n" }, POSIX::SA_SIGINFO()); kill USR1 => $$; print "end\\n"`, 'USR1 signo 10 SI_USER pid ours uid ours raw yes|end'],
  'SA_SIGINFO from a child': [`my ($from, $n) = (0, 0); on(POSIX::SIGUSR1(), sub { $from = $_[1]{pid}; $n++ }, POSIX::SA_SIGINFO()); my $pid = child(sub { kill USR1 => getppid }); my $end = time + 10; select undef, undef, undef, 0.05 while !$n && time < $end; waitpid $pid, 0; print $from == $pid ? "the child's pid" : "pid $from", "\\n"`, "the child's pid"],
  'SA_SIGINFO, then without': [`on(POSIX::SIGUSR1(), sub { print scalar(@_), "\\n" }, POSIX::SA_SIGINFO()); kill USR1 => $$; on(POSIX::SIGUSR1(), sub { print scalar(@_), "\\n" }); kill USR1 => $$`, '3|1'],
  'mask of the action': [`my $int = 0; $SIG{INT} = sub { $int++ }; on(POSIX::SIGUSR1(), sub { kill INT => $$; my $x = 1; print "inside $int\\n" }, 0, POSIX::SigSet->new(POSIX::SIGINT())); kill USR1 => $$; my $x = 1; print "after $int\\n"; my $now = POSIX::SigSet->new; POSIX::sigprocmask(POSIX::SIG_BLOCK(), POSIX::SigSet->new, $now); print "blocked ", join(",", grep { $now->ismember($_) } 1 .. 31), "\\n"`, 'inside 0|after 1|blocked '],
  'a blocked signal stays blocked': [`POSIX::sigprocmask(POSIX::SIG_BLOCK(), POSIX::SigSet->new(POSIX::SIGINT())); on(POSIX::SIGUSR1(), sub { print "handler\\n" }, 0, POSIX::SigSet->new(POSIX::SIGINT())); kill USR1 => $$; my $now = POSIX::SigSet->new; POSIX::sigprocmask(POSIX::SIG_BLOCK(), POSIX::SigSet->new, $now); print "blocked ", join(",", grep { $now->ismember($_) } 1 .. 31), "\\n"`, 'handler|blocked 2'],
  'SA_NODEFER': [`my $depth = 0; for my $flags (0, POSIX::SA_NODEFER()) { my $n = 0; my @seen; on(POSIX::SIGUSR1(), sub { $n++; push @seen, "in"; if ($n == 1) { kill USR1 => $$; my $x = 1 } push @seen, "out" }, $flags); kill USR1 => $$; my $x = 1; print "@seen\\n" }`, 'in out in out|in in out out'],
  'SA_RESETHAND': [`on(POSIX::SIGCHLD(), sub { print "handler\\n" }, POSIX::SA_RESETHAND()); kill CHLD => $$; kill CHLD => $$; print "end\\n"`, 'handler|end'],
  'from system': [`my $n = 0; on(POSIX::SIGUSR1(), sub { $n++; print "handler\\n" }); my $st = system("bash", "-c", "kill -USR1 $$"); print "status $st, handled $n\\n"`, 'handler|status 0, handled 1'],
  'from system, %SIG': [`my $n = 0; $SIG{USR1} = sub { $n++; print "handler\\n" }; my $st = system("bash", "-c", "kill -USR1 $$"); print "status $st, handled $n\\n"`, 'handler|status 0, handled 1'],
  'timeout: sleep': [`timeout(sleep => sub { sleep 20 })`, 'sleep: timeout in time'],
  'timeout: select': [`timeout(select => sub { select undef, undef, undef, 20 })`, 'select: timeout in time'],
  'timeout: sysread': [`pipe my $r, my $w; timeout(sysread => sub { sysread $r, my $x, 1 })`, 'sysread: timeout in time'],
  'timeout: <STDIN>': [`pipe my $r, my $w; open STDIN, "<&", $r; timeout("<STDIN>" => sub { my $x = <STDIN> })`, '<STDIN>: timeout in time'],
  'timeout: waitpid': [`my $pid = child(sub { sleep 20 }); timeout(waitpid => sub { waitpid $pid, 0 }); kill KILL => $pid; waitpid $pid, 0`, 'waitpid: timeout in time'],
  'timeout: accept': [`socket my $s, PF_UNIX, SOCK_STREAM, 0; unlink "/tmp/late.sock"; bind $s, pack_sockaddr_un("/tmp/late.sock") or die $!; listen $s, 1; timeout(accept => sub { accept my $c, $s })`, 'accept: timeout in time'],
  'timeout: flock': [`open my $f, ">", "/tmp/late.lock" or die; flock $f, LOCK_EX; pipe my $r, my $w; my $pid = child(sub { close $w; <$r> }); open my $g, ">", "/tmp/late.lock" or die; timeout(flock => sub { flock $g, LOCK_EX }); close $w; waitpid $pid, 0`, 'flock: timeout in time'],
  'timeout: system': [`timeout(system => sub { system "sleep", 4 })`, 'system: timeout in time'],
  'timeout: busy loop': [`timeout(loop => sub { 1 while 1 })`, 'loop: timeout in time'],
};

const OURS = {
  '130 signals in one call': [`my $n = 0; $SIG{USR1} = sub { $n++ }; kill USR1 => ($$) x 130; print $n > 0 ? "handled" : "lost", "\\n"`, 'handled'],
};

export default async function (ctx) {
  const { run, assert, native } = ctx;
  const rows = native ? ROWS : { ...ROWS, ...OURS };
  const bad = [];
  for (const [name, [code, want, env]] of Object.entries(rows)) {
    const r = await run(['timeout', '-k', '1', '30', 'perl', '-e', `${SETUP}${code}`], { cwd: '/tmp', ...(env && { env }) });
    const got = r.status === 0 ? r.stdout.replace(/\n$/, '').split('\n').join('|') : `exit ${r.status}`;
    if (got !== want || r.stderr) bad.push(`${name}: ${got}${r.status === 0 && r.stderr ? ` (${r.stderr.trim().slice(0, 200)})` : ''}`);
  }
  assert.deepEqual(bad, [], `signal handlers that don't work: ${bad.join('; ')}`);
  console.log(`late-signals: ${Object.keys(rows).length} rows: handlers from POSIX::sigaction, for SEGV, BUS, ILL and FPE and with PERL_SIGNALS=unsafe run, may die, and end a wait at the alarm`);
}
