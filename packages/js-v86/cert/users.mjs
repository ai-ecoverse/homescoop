import { ECHO } from './lib/images.mjs';
import { HOME, USER, asUser, output, v86Processes } from './lib/v86.mjs';

const OTHER = 'mallory';
const OTHER_HOME = `/home/${OTHER}`;

export default async function (ctx) {
  const { assert } = ctx;
  const v86 = await asUser(ctx);
  const { uid } = await ctx.addUser({ name: USER });
  await ctx.addUser({ name: OTHER });
  const other = (argv, options = {}) => ctx.run(argv, { cwd: OTHER_HOME, user: OTHER, ...options, env: { HOME: OTHER_HOME, ...(options.env ?? {}) } });
  await ctx.write(`${HOME}/echo.img`, ECHO);
  await ctx.write(`${OTHER_HOME}/echo.img`, ECHO);

  const planted = `${JSON.stringify({ pid: 1, port: 1, token: OTHER, boot: 0 })}\n`;
  for (const dir of [`/tmp/v86-${uid}`, `/tmp/vpod-${uid}`]) {
    let r = await other(['mkdir', '-m', '755', dir]);
    assert.equal(r.status, 0, output(r));
    r = await other(['tee', `${dir}/mine.json`], { stdin: planted });
    assert.equal(r.status, 0, output(r));
  }

  let r = await v86(['v86', 'start', '-n', 'mine', '-fda', 'echo.img']);
  assert.equal(r.status, 0, `another user's /tmp/v86-${uid} doesn't matter: ${output(r)}`);
  r = await v86(['v86', 'text', '-n', 'mine', '--wait', 'ready>$', '-t', '60']);
  assert.equal(r.status, 0, output(r));
  r = await v86(['stat', '-c', '%a %U', `${HOME}/.local/state/v86/run`, `${HOME}/.local/state/v86/run/mine.json`]);
  assert.equal(r.stdout, `700 ${USER}\n600 ${USER}\n`, "the VM's record is private, in ~/.local/state/v86/run");
  r = await other(['cat', `/tmp/v86-${uid}/mine.json`]);
  assert.equal(r.stdout, planted, "the other user's files are left as they were");

  const theirs = '/tmp/mallory-run';
  r = await other(['v86', 'start', '-fda', 'echo.img'], { env: { XDG_RUNTIME_DIR: theirs } });
  assert.equal(r.status, 0, output(r));
  for (const argv of [['v86', 'text', '-n', 'mine'], ['v86', 'type', '-n', 'mine', 'x'], ['v86', 'stop', '-n', 'mine'], ['v86', 'ls'], ['v86', 'start', '-n', 'mine', '-fda', 'echo.img']]) {
    r = await v86(argv, { env: { XDG_RUNTIME_DIR: theirs } });
    assert.equal(r.status, 1, `${argv.join(' ')}: ${output(r)}`);
    assert.match(r.stderr, /refusing \/tmp\/mallory-run: it belongs to uid \d+, not to you/, `${argv.join(' ')} refuses another user's XDG_RUNTIME_DIR`);
  }
  r = await other(['v86', 'text', '--wait', 'ready>$', '-t', '60'], { env: { XDG_RUNTIME_DIR: theirs } });
  assert.equal(r.status, 0, `the other user's VM is untouched: ${output(r)}`);
  assert.doesNotMatch(r.stdout, /ready> x/);
  r = await other(['v86', 'stop'], { env: { XDG_RUNTIME_DIR: theirs } });
  assert.equal(r.status, 0, output(r));

  r = await v86(['v86', 'ls'], { env: { XDG_RUNTIME_DIR: '/tmp' } });
  assert.equal(r.status, 1, output(r));
  assert.match(r.stderr, /refusing \/tmp: it belongs to uid 0/);

  const run = `${HOME}/.local/state/v86/run`;
  r = await v86(['chmod', '777', run]);
  r = await v86(['v86', 'text', '-n', 'mine']);
  assert.equal(r.status, 1, output(r));
  assert.match(r.stderr, /refusing .*\/\.local\/state\/v86\/run: it can be written by others \(mode 0777\)/);
  r = await v86(['chmod', '700', run]);
  r = await v86(['v86', 'stop', '-n', 'mine']);
  assert.equal(r.status, 0, output(r));
  r = await v86(['ln', '-s', `/tmp/v86-${uid}/mine.json`, `${run}/mine.json`]);
  assert.equal(r.status, 0, output(r));
  r = await v86(['v86', 'text', '-n', 'mine']);
  assert.equal(r.status, 1, output(r));
  assert.match(r.stderr, /refusing .*\/run\/mine\.json: it is not a regular file/);
  await v86(['rm', `${run}/mine.json`]);
  assert.deepEqual(await v86Processes(v86), []);
}
