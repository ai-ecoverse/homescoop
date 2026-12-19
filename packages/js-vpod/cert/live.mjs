import { HOME, asUser, output, serveRegistry, vpodProcesses } from './lib/vpod.mjs';

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

export default async function (ctx) {
  const { assert } = ctx;
  const vpod = await asUser(ctx);
  await serveRegistry(ctx);

  let r = await vpod(['vpod', 'start', '-n', 'live']);
  assert.equal(r.status, 0, output(r));
  assert.match(r.stderr, /session 'live' is live \(pid \d+\)/);
  const server = await vpodProcesses(vpod);
  assert.equal(server.length, 1, `one vpod process serves the live session: ${server}`);
  assert.match(server[0], /vpod __serve -n live$/);

  r = await vpod(['vpod', 'start', '-n', 'live']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /session 'live' is already live/);

  r = await vpod(['vpod', 'run', '-n', 'live', '(i=0; while :; do i=$((i+1)); echo $i > /tmp/ticks; sleep 0.2; done) >/dev/null 2>&1 & echo started']);
  assert.equal(r.stdout, 'started\n', output(r));
  r = await vpod(['vpod', 'run', '-n', 'live', 'cat /tmp/ticks']);
  const first = Number(r.stdout);
  await pause(4000);
  r = await vpod(['vpod', 'run', '-n', 'live', 'cat /tmp/ticks']);
  const second = Number(r.stdout);
  assert.ok(second - first >= 8, `a background process keeps running between commands of a live session (${first} then ${second} after 4 s)`);

  r = await vpod(['vpod', 'python', '-n', 'live', 'print(40 + 2)']);
  assert.equal(r.stdout, '42\n', output(r));
  r = await vpod(['vpod', 'run', '-n', 'live', 'sh -c "exit 5"']);
  assert.equal(r.status, 5);
  r = await vpod(['vpod', 'run', '-n', 'live', '--fresh', 'true']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /session 'live' is live; "vpod stop -n live" first/);
  r = await vpod(['vpod', 'rm', 'live']);
  assert.equal(r.status, 1);
  r = await vpod(['vpod', 'ls', '--json']);
  assert.equal(JSON.parse(r.stdout).find((s) => s.name === 'live').live > 0, true);

  r = await vpod(['vpod', 'stop', '-n', 'live']);
  assert.equal(r.status, 0, output(r));
  assert.match(r.stderr, /saved session 'live' \([0-9.]+ MiB\) and stopped it/);
  assert.deepEqual(await vpodProcesses(vpod), [], 'after vpod stop no vpod process is left');
  r = await vpod(['vpod', 'ls', '--json']);
  assert.equal(JSON.parse(r.stdout).find((s) => s.name === 'live').live, null);

  r = await vpod(['vpod', 'run', '-n', 'live', 'cat /tmp/ticks']);
  const saved = Number(r.stdout);
  assert.ok(saved >= second, `vpod stop saved the running machine (${saved})`);
  await pause(2000);
  r = await vpod(['vpod', 'run', '-n', 'live', 'cat /tmp/ticks']);
  assert.ok(Number(r.stdout) - saved <= 2, 'a saved session is paused between commands');

  r = await vpod(['vpod', 'start', '-n', 'live']);
  assert.equal(r.status, 0, output(r));
  r = await vpod(['vpod', 'run', '-n', 'live', 'echo after-restart > /root/marker']);
  const [pid] = (await vpodProcesses(vpod)).map((l) => Number(l.split(/\s+/)[0]));
  r = await vpod(['kill', '-TERM', String(pid)]);
  for (let i = 0; i < 100 && (await vpodProcesses(vpod)).length; i++) await pause(100);
  assert.deepEqual(await vpodProcesses(vpod), [], 'SIGTERM ends a live session');
  r = await vpod(['vpod', 'run', '-n', 'live', 'cat /root/marker']);
  assert.equal(r.stdout, 'after-restart\n', 'SIGTERM saves a live session like vpod stop');

  r = await vpod(['vpod', 'start', '-n', 'live']);
  assert.equal(r.status, 0, output(r));
  r = await vpod(['vpod', 'run', '-n', 'live', 'echo lost > /root/marker']);
  r = await vpod(['vpod', 'stop', '-n', 'live', '--force']);
  assert.equal(r.status, 0, output(r));
  assert.deepEqual(await vpodProcesses(vpod), []);
  r = await vpod(['vpod', 'run', '-n', 'live', 'cat /root/marker']);
  assert.equal(r.stdout, 'after-restart\n', 'vpod stop --force ends it without saving');

  r = await vpod(['vpod', 'start', '-n', 'stale']);
  assert.equal(r.status, 0, output(r));
  const runtime = `${HOME}/.local/state/vpod/run/stale.json`;
  assert.notEqual(await ctx.read(runtime), null, 'a live session has its record in the private runtime dir under ~/.local/state/vpod/run');
  const [stale] = (await vpodProcesses(vpod)).map((l) => Number(l.split(/\s+/)[0]));
  r = await vpod(['kill', '-KILL', String(stale)]);
  for (let i = 0; i < 100 && (await vpodProcesses(vpod)).length; i++) await pause(100);
  r = await vpod(['vpod', 'run', '-n', 'stale', 'echo resumed-without-server']);
  assert.equal(r.stdout, 'resumed-without-server\n', 'a live session whose process is gone, as after a reload, is cleaned up and the session runs saved');
  assert.equal(await ctx.read(runtime), null);
  r = await vpod(['vpod', 'stop', '-n', 'stale']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /session 'stale' is not live/);
  await vpod(['vpod', 'rm', '--all']);
  assert.equal(await ctx.read(`${HOME}/.local/state/vpod/sessions/live.json`), null);
}
