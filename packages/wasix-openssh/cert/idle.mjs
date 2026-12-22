const IDLE = 'echo ready; exec sleep 60';

export default async function idle(ctx) {
  const { assert, hostUser, published, pty, run } = ctx;
  const peer = `${hostUser}@sshd.cert.internal`;
  const old = await published('ssh');

  const kill = async (ssh, signal) => {
    const script = [
      `${ssh} -o BatchMode=yes ${peer} '${IDLE}' > /tmp/idle.out & p=$!`,
      'line=; for i in $(seq 1 100); do read -r line < /tmp/idle.out && break; sleep 0.2; done',
      'echo "$line"; sleep 2',
      `kill -${signal} $p`,
      'for i in $(seq 1 25); do kill -0 $p 2>/dev/null || break; sleep 0.2; done',
      'kill -0 $p 2>/dev/null && echo running && kill -KILL $p',
      'wait $p; echo "rc=$?"',
    ].join('\n');
    const r = await run(['bash', '-c', script]);
    return r.stdout.trim().split(/\s+/).join(' ');
  };
  for (const signal of ['TERM', 'HUP', 'INT', 'QUIT']) {
    assert.equal(await kill('ssh', signal), 'ready rc=255', `SIG${signal} ends an idle ssh within 5 s`);
    assert.equal(await kill(old, signal), 'ready running rc=137', `SIG${signal} and the published ssh`);
  }

  for (const [name, key] of [['^C', '\x03'], ['^\\', '\x1c']]) {
    const type = (ssh) =>
      pty([ssh, '-o', 'BatchMode=yes', peer, IDLE], {
        steps: [{ expect: 'ready', timeoutMs: 20000 }, { sleepMs: 2000 }, { write: key }],
        timeoutMs: 5000,
      });
    const now = await type('ssh');
    assert.equal(now.status, 255, `${name} in an idle ssh without a remote terminal: ${now.status} ${now.out}`);
    const before = await type(old);
    assert.ok(!before.failedStep, before.out);
    assert.equal(before.status, null, `${name} and the published ssh: ${before.status} ${before.out}`);
  }

  const resized = await pty(['ssh', '-t', '-o', 'BatchMode=yes', peer, 'trap "stty size" WINCH; trap "exit 9" QUIT; echo ready; while :; do sleep 0.2; done'], {
    cols: 80,
    rows: 24,
    steps: [
      { expect: 'ready', timeoutMs: 20000 },
      { sleepMs: 2000 },
      { resize: [132, 50] },
      { expect: '50 132', timeoutMs: 5000 },
      { sleepMs: 2000 },
      { resize: [101, 33] },
      { expect: '33 101', timeoutMs: 5000 },
      { write: '\x1c' },
    ],
    timeoutMs: 10000,
  });
  assert.ok(!resized.failedStep, `stuck at ${JSON.stringify(resized.failedStep)}:\n${resized.out}`);
  assert.equal(resized.status, 9, `^\\ in ssh -t reaches the remote: ${resized.status} ${resized.out}`);
  console.log('idle: in a session with no traffic, SIGTERM, SIGHUP, SIGINT, SIGQUIT, ^C and ^\\ end ssh with 255 within 5 s, where the published ssh keeps running; with -t, two resizes and ^\\ reach the remote');
}
