const LIMIT_S = 10;

const PRELUDE = `
d=$(mktemp -d) && cd "$d" || exit 99
start() { t0=\${EPOCHREALTIME/./}; "$@" > out 2>&1 & pid=$!; }
alive() { t=\${EPOCHREALTIME/./}; kill -0 $pid 2>/dev/null && [ $(( t - t0 )) -lt ${LIMIT_S}000000 ]; }
ready() { while [ ! -e ready ] && alive; do sleep 0.1; done; t0=\${EPOCHREALTIME/./}; }
finish() {
  while alive; do sleep 0.1; done
  if kill -0 $pid 2>/dev/null; then kill -KILL $pid; wait $pid; echo "hung: still running after ${LIMIT_S} s, killed"; return; fi
  wait $pid; rc=$?; t=\${EPOCHREALTIME/./}
  echo "rc=$rc ms=$(( (t - t0) / 1000 )) out=$(cat out)"
}
`;

const ALARM = String.raw`eval { local $SIG{ALRM} = sub { die "t\n" }; alarm 1; my $i = 0; $i++ while 1 }; print "got=$@"`;
const READY = String.raw`open my $r, ">", "ready" or die "ready: $!"; close $r; my $i = 0; $i++ while 1`;

const ROWS = {
  alarm: `start perl -e '${ALARM}'; finish`,
  script: `printf '%s\\n' '#!/usr/bin/env perl' '${ALARM}' > busy.pl && chmod +x busy.pl; start ./busy.pl; finish`,
  term: `start perl -e '$SIG{TERM} = sub { print "term\\n"; exit 7 }; ${READY}'; ready; kill -TERM $pid; finish`,
  defaultTerm: `start perl -e '${READY}'; ready; kill -TERM $pid; finish`,
  defaultKill: `start perl -e '${READY}'; ready; kill -KILL $pid; finish`,
};

export default async function (ctx) {
  const { run, assert } = ctx;
  const kv = ctx.kernel?.version ?? '';
  assert.match(kv, /^\d+\.\d+\.\d+/, `the harness names the cert kernel: ${JSON.stringify(ctx.kernel)}`);
  const [maj, min] = kv.split('.').map(Number);
  const loops = maj > 1 || (maj === 1 && min >= 206);
  const row = async (name) => {
    const r = await run(['bash', '-c', `${PRELUDE}${ROWS[name]}\ncd /tmp && rm -rf "$d"`], { cwd: '/tmp' });
    assert.equal(r.status, 0, `${name}: bash rc=${r.status} ${r.stdout}${r.stderr}`);
    const line = r.stdout.trim();
    console.log(`busy-signals ${name} (slicc-kernel ${kv}): ${line}`);
    return { line, ms: Number(/ ms=(\d+) /.exec(line)?.[1] ?? NaN) };
  };
  if (loops) {
    const alarm = await row('alarm');
    assert.match(alarm.line, /^rc=0 ms=\d+ out=got=t$/, `the alarm one-liner in a busy loop prints got=t within ${LIMIT_S} s (homescoop#1634): ${alarm.line}`);
    assert.ok(alarm.ms < 5000, `the alarm one-liner ends within a few seconds of alarm 1: ${alarm.ms} ms`);
    const term = await row('term');
    assert.match(term.line, /^rc=7 ms=\d+ out=term$/, `kill -TERM reaches a busy loop's $SIG{TERM} handler within ${LIMIT_S} s (homescoop#1634): ${term.line}`);
    const script = await row('script');
    assert.match(script.line, /^rc=0 ms=\d+ out=got=t$/, `a #!/usr/bin/env perl script, as prove and cpan are, gets the alarm in a busy loop within ${LIMIT_S} s: ${script.line}`);
  } else {
    console.log(`busy-signals: slicc-kernel ${kv} has no loopSignals (1.206.0), so the handler rows run on cert/meta.json's 1.206.0 extra kernel`);
  }
  const defaultTerm = await row('defaultTerm');
  assert.match(defaultTerm.line, /^rc=143 ms=\d+ out=$/, `kill -TERM with the default action ends a busy perl with 143: ${defaultTerm.line}`);
  const defaultKill = await row('defaultKill');
  assert.match(defaultKill.line, /^rc=137 ms=\d+ out=$/, `kill -KILL ends a busy perl with 137: ${defaultKill.line}`);
  const perl = ctx.installed?.[0]?.slicc?.commands?.perl;
  assert.equal(perl?.loopSignals, true, `package.json's perl command sets loopSignals: ${JSON.stringify(perl)}`);
}
