import { HOME, USER, asUser, output, serveRegistry, vpodProcesses } from './lib/vpod.mjs';

const OTHER = 'mallory';
const OTHER_HOME = `/home/${OTHER}`;

export default async function (ctx) {
  const { assert } = ctx;
  const vpod = await asUser(ctx);
  const { uid } = await ctx.addUser({ name: USER });
  await ctx.addUser({ name: OTHER });
  const other = (argv, options = {}) => ctx.run(argv, { cwd: OTHER_HOME, user: OTHER, ...options, env: { HOME: OTHER_HOME, ...(options.env ?? {}) } });
  await serveRegistry(ctx);

  const squat = `/tmp/vpod-${uid}`;
  const planted = `${JSON.stringify({ pid: 1, port: 1, token: OTHER, boot: 0, snapshot: 'vsnap-base-256mb' })}\n`;
  let r = await other(['mkdir', '-m', '755', squat]);
  assert.equal(r.status, 0, output(r));
  r = await other(['tee', `${squat}/default.json`], { stdin: planted });
  assert.equal(r.status, 0, output(r));

  r = await vpod(['vpod', 'run', 'echo still mine']);
  assert.equal(r.status, 0, `another user's /tmp/vpod-${uid} does not break vpod run: ${output(r)}`);
  assert.equal(r.stdout, 'still mine\n');
  r = await vpod(['vpod', 'start']);
  assert.equal(r.status, 0, output(r));
  r = await vpod(['vpod', 'run', 'echo live']);
  assert.equal(r.stdout, 'live\n', output(r));
  r = await vpod(['vpod', 'ls', '--json']);
  assert.ok(JSON.parse(r.stdout).find((s) => s.name === 'default').live > 0, output(r));
  r = await vpod(['vpod', 'stop']);
  assert.equal(r.status, 0, output(r));
  r = await other(['cat', `${squat}/default.json`]);
  assert.equal(r.stdout, planted, "the other user's files are left as they were");

  r = await vpod(['vpod', 'info', '--json']);
  const runtime = JSON.parse(r.stdout).dirs.runtime;
  assert.equal(runtime, `${HOME}/.local/state/vpod/run`);
  r = await vpod(['stat', '-c', '%a %U', runtime]);
  assert.equal(r.stdout, `700 ${USER}\n`, 'the runtime dir is private');

  const theirs = '/tmp/mallory-run';
  r = await other(['vpod', 'start', '-n', 'default'], { env: { XDG_RUNTIME_DIR: theirs } });
  assert.equal(r.status, 0, output(r));
  r = await vpod(['vpod', 'run', 'echo nope'], { env: { XDG_RUNTIME_DIR: theirs } });
  assert.equal(r.status, 1, output(r));
  assert.match(r.stderr, /refusing \/tmp\/mallory-run: it belongs to uid \d+, not to you/);
  assert.equal(r.stdout, '', "a command never runs in another user's live session");
  r = await vpod(['vpod', 'stop'], { env: { XDG_RUNTIME_DIR: theirs } });
  assert.equal(r.status, 1, output(r));
  assert.match(r.stderr, /refusing \/tmp\/mallory-run/);
  r = await other(['vpod', 'run', 'echo hers'], { env: { XDG_RUNTIME_DIR: theirs } });
  assert.equal(r.stdout, 'hers\n', "the other user's live session is untouched");
  r = await other(['vpod', 'stop'], { env: { XDG_RUNTIME_DIR: theirs } });
  assert.equal(r.status, 0, output(r));
  assert.deepEqual(await vpodProcesses(other), []);

  r = await vpod(['vpod', 'run', 'true'], { env: { XDG_RUNTIME_DIR: '/tmp' } });
  assert.equal(r.status, 1, output(r));
  assert.match(r.stderr, /refusing \/tmp: it belongs to uid 0/, 'XDG_RUNTIME_DIR must be a directory of the caller');

  r = await vpod(['chmod', '777', runtime]);
  assert.equal(r.status, 0, output(r));
  r = await vpod(['vpod', 'run', 'true']);
  assert.equal(r.status, 1, output(r));
  assert.match(r.stderr, /refusing .*\/\.local\/state\/vpod\/run: it can be written by others \(mode 0777\)/);
  r = await vpod(['chmod', '700', runtime]);
  r = await vpod(['ln', '-s', `${squat}/default.json`, `${runtime}/default.json`]);
  assert.equal(r.status, 0, output(r));
  r = await vpod(['vpod', 'run', 'true']);
  assert.equal(r.status, 1, output(r));
  assert.match(r.stderr, /refusing .*\/run\/default\.json: it is not a regular file/);
  r = await vpod(['rm', `${runtime}/default.json`]);
  r = await vpod(['vpod', 'run', 'echo back']);
  assert.equal(r.stdout, 'back\n', output(r));
  await vpod(['vpod', 'rm', '--all']);
  await other(['vpod', 'rm', '--all'], { env: { XDG_RUNTIME_DIR: theirs } });
}
