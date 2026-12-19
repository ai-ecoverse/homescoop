export default async function (ctx) {
  const { run, pty, assert } = ctx;
  for (const [loop, done] of [
    ['i=0; while ((i<50000000)); do ((i++)); done; echo after=$i', /after=/],
    ['while :; do :; done; echo after-forever', /after-forever/],
  ]) {
    const r = await pty(['bash', '--norc', '-i'], {
      steps: [
        { expect: '[$#] ' },
        { write: `${loop}\r` },
        { expect: 'done; echo after', timeoutMs: 5000 },
        { sleepMs: 300, write: '\x03' },
        { expect: '[$#] ', timeoutMs: 5000 },
        { write: 'echo "ok=$((6*7))"\r' },
        { expect: 'ok=42', timeoutMs: 5000 },
        { expect: '[$#] ', timeoutMs: 5000 },
        { write: 'exit 0\r' },
      ],
      timeoutMs: 15000,
    });
    assert.ok(!r.failedStep, `${loop}: a ^C 300 ms in didn't bring bash back to its prompt: step ${JSON.stringify(r.failedStep)}\n${JSON.stringify(r.out.slice(-400))}`);
    assert.doesNotMatch(r.out.split('done; echo after').pop(), done, `${loop}: the loop ran to its end and the command after it ran: ${JSON.stringify(r.out.slice(-400))}`);
    assert.equal(r.status, 0, `${loop}: bash exited ${r.status}`);
  }

  const trappedPty = await pty(['bash', '--norc', '-i'], {
    steps: [
      { expect: '[$#] ' },
      { write: `trap 'echo got; n=1' INT; n=0; while ((n==0)); do :; done; echo "n=$((n+0))"\r` },
      { expect: 'done; echo "n=', timeoutMs: 5000 },
      { sleepMs: 300, write: '\x03' },
      { expect: 'got\r\nn=1\r\n', timeoutMs: 5000 },
      { expect: '[$#] ', timeoutMs: 5000 },
      { write: 'exit 0\r' },
    ],
    timeoutMs: 15000,
  });
  assert.ok(!trappedPty.failedStep, `trap 'echo got; n=1' INT, then a ^C 300 ms into while ((n==0)); do :; done: the trap runs, sets n=1 and the loop ends, as GNU bash does: step ${JSON.stringify(trappedPty.failedStep)}\n${JSON.stringify(trappedPty.out.slice(-400))}`);
  assert.equal(trappedPty.status, 0, `trapped ^C: bash exited ${trappedPty.status}`);

  const watchdog = (pid) => `(sleep 20; kill -KILL ${pid}) >/dev/null 2>&1 & w=$!`;
  const trapped = await run(['bash', '-c', `trap 'echo got; n=1' INT; n=0; (sleep 0.5; kill -INT $$) & ${watchdog('$$')}; while ((n==0)); do :; done; kill $w; echo n=$n`], { cwd: '/tmp' });
  assert.equal(trapped.stdout, 'got\nn=1\n', `bash -c: a SIGINT that another process sends into a trapped loop of builtins runs the trap, which ends the loop, as GNU bash does; rc 137 and no output is the row's 20 s kill -KILL of a hang: rc ${trapped.status} ${JSON.stringify(trapped.stdout + trapped.stderr)}`);
  assert.equal(trapped.status, 0, trapped.stderr);

  const term = await run(['bash', '-c', `bash -c 'while :; do :; done' & p=$!; sleep 0.5; kill -TERM $p; ${watchdog('$p')}; wait $p; echo rc=$?; kill $w`], { cwd: '/tmp' });
  assert.equal(term.stdout, 'rc=143\n', `kill -TERM of a child bash spinning in while :; do :; done ends it by SIGTERM, rc 143, as GNU bash; rc=137 is the row's 20 s kill -KILL: ${JSON.stringify(term.stdout + term.stderr)}`);
  assert.equal(term.status, 0, term.stderr);
  console.log('builtin-loop-sigint: a ^C 300 ms into a loop of builtins (an arithmetic loop to 50000000, while :) returns bash to its prompt; nothing after the loop runs; bash reads the next line; a trapped ^C, and a trapped SIGINT from another process, run the trap inside the loop (got, n=1); kill -TERM ends a child bash spinning in while : with rc 143');
}
