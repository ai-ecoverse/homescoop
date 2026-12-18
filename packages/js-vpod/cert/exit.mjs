import { asUser, output, serveRegistry } from './lib/vpod.mjs';

export default async function (ctx) {
  const { assert } = ctx;
  const vpod = await asUser(ctx);
  await serveRegistry(ctx);

  let r = await vpod(['vpod', 'run', '-n', 'ends', 'cd /tmp && echo before > f']);
  assert.equal(r.status, 0, output(r));
  r = await vpod(['vpod', 'run', '-n', 'ends', 'cd / && echo after > /tmp/f; exit 3']);
  assert.equal(r.status, 3, `exit's status comes back: ${output(r)}`);
  assert.match(r.stderr, /the guest's shell exited, which ends its machine; session 'ends' is kept as it was before this command/);
  r = await vpod(['vpod', 'run', '-n', 'ends', 'pwd; cat /tmp/f']);
  assert.equal(r.status, 0, output(r));
  assert.equal(r.stdout, '/tmp\nbefore\n', 'the session resumes as it was before the command that exited');

  r = await vpod(['vpod', 'run', '-n', 'ends-new', 'exit 0']);
  assert.equal(r.status, 0, output(r));
  assert.match(r.stderr, /session 'ends-new' starts from the snapshot next time/);
  r = await vpod(['vpod', 'ls', '--json']);
  assert.equal(JSON.parse(r.stdout).some((s) => s.name === 'ends-new'), false, 'nothing was saved for a new session whose shell exited');
  await vpod(['vpod', 'rm', 'ends']);
}
