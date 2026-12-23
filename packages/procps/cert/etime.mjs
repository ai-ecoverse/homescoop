const seconds = (text) => {
  const [, d = 0, h = 0, m, s] = /^(?:(\d+)-)?(?:(\d\d):)?(\d\d):(\d\d)$/.exec(text) ?? [];
  return m === undefined ? NaN : ((+d * 24 + +h) * 60 + +m) * 60 + +s;
};

export default async function (ctx) {
  const { run, assert } = ctx;
  const start = await run(['bash', '-c', 'sleep 120 & echo $!'], { cwd: '/tmp' });
  assert.equal(start.status, 0, start.stderr);
  const pid = start.stdout.trim();
  const look = async () => {
    const r = await run(['ps', '-o', 'etime=,etimes=,pcpu=', '-p', pid], { cwd: '/tmp' });
    assert.deepEqual([r.stderr, r.status], ['', 0], r.stdout);
    const [etime, etimes, pcpu] = r.stdout.trim().split(/\s+/);
    return { etime: seconds(etime), etimes: Number(etimes), pcpu: Number(pcpu), text: r.stdout };
  };
  try {
    const from = Date.now();
    const first = await look();
    assert.ok(first.etimes < 60, `ps -o etimes of a job that just started is small: ${first.text}`);
    await run(['sleep', '3'], { cwd: '/tmp' });
    const later = await look();
    const passed = (Date.now() - from) / 1000 + 1;
    const grown = later.etimes - first.etimes;
    assert.ok(grown >= 2 && grown <= passed + 1, `etimes grows with the time: ${first.text} then, ${passed} s later, ${later.text}`);
    for (const r of [first, later]) {
      assert.ok(Math.abs(r.etime - r.etimes) <= 1, `etime and etimes agree: ${r.text}`);
      assert.ok(r.pcpu >= 0 && r.pcpu <= 100, `%CPU of a sleeping job: ${r.text}`);
    }
  } finally {
    await run(['bash', '-c', `kill ${pid}`], { cwd: '/tmp' });
  }
  const up = await run(['uptime', '-c', '-p'], { cwd: '/tmp' });
  assert.match(up.stdout, /^up /, `uptime -c -p: ${up.stdout}${up.stderr}`);
  console.log('ps -o etime, etimes and pcpu of a job that just started, and three seconds later');
}
