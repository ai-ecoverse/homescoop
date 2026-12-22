const PORT = 18150;
const WS = `ws://127.0.0.1:${PORT}/`;
const LOG = /^\S+Z\s+(?:TRACE|DEBUG|INFO|WARN|ERROR) /;

function input() {
  const b = Buffer.alloc(1024 * 1024);
  let x = 1859;
  for (let i = 0; i < b.length; i++) {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    b[i] = i < 256 ? i : x >>> 24;
  }
  return b;
}

export default async function (ctx) {
  const { assert } = ctx;
  await ctx.addUser({ name: 'cone' });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const run = (argv, env = {}) => Promise.race([
    ctx.run(argv, { cwd: '/home/cone', user: 'cone', env }),
    sleep(60000).then(() => ({ status: 'no exit within 60 s', stdout: '', stderr: '' })),
  ]);
  const out = (r) => `rc=${r.status} stdout=${JSON.stringify(r.stdout.slice(-300))} stderr=${JSON.stringify(r.stderr.slice(-500))}`;
  const lines = (s) => s.split('\n').filter(Boolean);
  const readfile = (rl) => run(['websocat', '-b', 'readfile:nope.bin', WS], { RUST_LOG: rl });
  const server = ctx.run(['websocat', '--global-timeout-ms', '180000', '--global-timeout-force-exit', '-s', String(PORT), 'mirror:'], { cwd: '/home/cone', user: 'cone' }).catch((e) => ({ error: String(e) }));
  await sleep(1500);
  const failed = [];
  const row = async (name, fn) => {
    try {
      await fn();
    } catch (e) {
      failed.push({ name, why: String(e?.message ?? e).split('\n')[0] });
    }
  };

  await row('error-level', async () => {
    const warn = await readfile('warn');
    assert.equal(warn.status, 16, `RUST_LOG=warn on a missing readfile: exits 16: ${out(warn)}`);
    assert.match(warn.stderr, /^\S+\s+WARN websocat::scenario_executor::file: Failed to open file/m, `RUST_LOG=warn logs the WARN line: ${out(warn)}`);
    const error = await readfile('error');
    assert.equal(error.status, 16, `RUST_LOG=error keeps the exit code: ${out(error)}`);
    assert.equal(error.stdout, '', `RUST_LOG=error: nothing on stdout: ${out(error)}`);
    assert.match(error.stderr, /^\S+\s+ERROR websocat::\S+: No such file or directory/m, `RUST_LOG=error keeps the ERROR line: ${out(error)}`);
    assert.doesNotMatch(error.stderr, / WARN /, `RUST_LOG=error drops the WARN line: ${out(error)}`);
  });

  await row('per-target', async () => {
    const only = await readfile('websocat::scenario_executor::file=warn,off');
    assert.equal(only.status, 16, `file=warn,off keeps the exit code: ${out(only)}`);
    assert.equal(only.stdout, '', `file=warn,off: nothing on stdout: ${out(only)}`);
    assert.equal(lines(only.stderr).length, 1, `RUST_LOG=websocat::scenario_executor::file=warn,off logs only that target's line: ${out(only)}`);
    assert.match(only.stderr, /^\S+\s+WARN websocat::scenario_executor::file: Failed to open file `"nope\.bin"`/, `file=warn,off: the WARN line of websocat::scenario_executor::file: ${out(only)}`);
    const not = await readfile('websocat::scenario_executor::file=off,warn');
    assert.equal(not.status, 16, `file=off,warn keeps the exit code: ${out(not)}`);
    assert.equal(lines(not.stderr).length, 1, `RUST_LOG=websocat::scenario_executor::file=off,warn logs only the other target's line: ${out(not)}`);
    assert.match(not.stderr, /^\S+\s+ERROR websocat::\S+: No such file or directory/, `file=off,warn: the ERROR line, not file's WARN: ${out(not)}`);
  });

  await row('unparsable', async () => {
    const bad = await readfile('websocat=loud');
    assert.equal(bad.status, 16, `an unparsable RUST_LOG keeps the exit code: ${out(bad)}`);
    assert.equal(bad.stdout, '', `an unparsable RUST_LOG: stdout stays empty: ${out(bad)}`);
    assert.match(bad.stderr, /^Ignoring `RUST_LOG="websocat=loud"`: .+\n$/, `RUST_LOG=websocat=loud prints only "Ignoring \`RUST_LOG=…\`" on stderr: ${out(bad)}`);
  });

  const data = input();
  await ctx.write('/tmp/rust-log-in.bin', data);
  await ctx.run(['chmod', '644', '/tmp/rust-log-in.bin'], { cwd: '/' });
  for (const level of ['debug', 'trace']) {
    await row(`binary-${level}`, async () => {
      const r = await run(['bash', '-c', `websocat -b ${WS} < /tmp/rust-log-in.bin > ${level}.bin 2> ${level}.err`], { RUST_LOG: level });
      const got = await ctx.readBytes(`/home/cone/${level}.bin`);
      const err = (await ctx.read(`/home/cone/${level}.err`)) ?? '';
      const logs = (s) => s.split('\n').filter((l) => LOG.test(l));
      assert.equal(r.status, 0, `-b with RUST_LOG=${level}: ${out(r)} ${err.slice(-400)}`);
      assert.ok(got?.equals(data), `-b with RUST_LOG=${level}: stdout is the ${data.length} bytes sent, byte for byte: got ${got?.length} bytes, ${logs(got?.toString('latin1') ?? '').length} log lines among them`);
      const tag = ` ${level.toUpperCase()} `;
      assert.ok(logs(err).some((l) => l.includes(tag)), `-b with RUST_LOG=${level} logs${tag}lines, on stderr: ${logs(err).length} log lines there`);
    });
  }

  console.log(`rust-log: ${5 - failed.length} of 5 rows pass${failed.length ? `; failed ${failed.map((f) => f.name).join(', ')}` : ''}`);
  assert.equal(failed.length, 0, `rust-log: failed rows: ${failed.map((f) => f.name).join(', ')}\n${failed.map((f) => `${f.name}: ${f.why}`).join('\n')}`);
  const done = await Promise.race([server, sleep(100).then(() => null)]);
  assert.equal(done, null, 'the server is still serving');
}
