import { readFileSync } from 'node:fs';

const script = readFileSync(new URL('./fixtures/spawn-attributes.py', import.meta.url), 'utf8');

export async function observe({ run, write, assert }) {
  const path = '/home/spawn-attributes.py';
  await write(path, script);
  const r = await run(['python3', path]);
  assert.equal(r.status, 0, `rc=${r.status}\n${r.stdout}\n${r.stderr}`);
  const rows = Object.fromEntries(r.stdout.trim().split('\n').map(line => JSON.parse(line)));
  console.log('spawn-attributes:', JSON.stringify(rows));
  const { parent, plain, empty, shell, status } = rows;
  assert.deepEqual(parent.mask, [12], 'parent blocks SIGUSR2');
  assert.notEqual(plain.pid, parent.pid);
  assert.equal(plain.session, parent.session, 'plain spawn inherits the session');
  assert.equal(plain.group, parent.group, 'plain spawn inherits the process group');
  assert.deepEqual(plain.mask, [12], 'plain spawn inherits the parent mask (SIGUSR2)');
  assert.equal(plain.word, 'explicit environment', 'plain spawn passes the supplied environment');
  assert.equal(empty.word, 'explicit environment', 'spawn with setsigmask=() passes the same environment');
  assert.equal(shell, 42, 'os.system runs the shell calculation');
  assert.equal(status, 7, 'os.system returns the command status');
  return rows;
}

export default async function (ctx) {
  const { parent, session, group, newgroup, mask, empty, shellenv } = await observe(ctx);
  ctx.assert.equal(shellenv, 'caller environment', "os.system's shell gets the caller's environment (wasix-sysroot -46's system())");
  ctx.assert.notEqual(session.session, parent.session, 'start_new_session leaves the parent session');
  ctx.assert.equal(session.session, session.pid, 'the child leads its new session');
  ctx.assert.notEqual(group, 'ENOTSUP', 'process_group=0 starts a child');
  ctx.assert.notEqual(group.group, parent.group, 'process_group=0 leaves the parent group');
  ctx.assert.equal(group.group, group.pid, 'the child leads its new process group');
  ctx.assert.equal(group.session, parent.session, 'a new group stays in the parent session');
  ctx.assert.equal(newgroup.group, newgroup.pid, 'os.posix_spawn with setpgroup=0 creates a group');
  ctx.assert.deepEqual(empty.mask, [], 'setsigmask=() clears the inherited mask');
  ctx.assert.deepEqual(mask.mask, [10], 'setsigmask replaces SIGUSR2 with SIGUSR1');
}
