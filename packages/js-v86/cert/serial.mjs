import { SECTORS, SERIAL, sha256 as imageSha } from './lib/images.mjs';
import { HOME, asUser, output } from './lib/v86.mjs';

export default async function (ctx) {
  const { assert } = ctx;
  const v86 = await asUser(ctx);
  assert.equal(imageSha(SERIAL), SECTORS.serial);
  await ctx.write(`${HOME}/serial.img`, SERIAL);

  let r = await v86(['v86', 'start', '-n', 'com', '-fda', 'serial.img', '-m', '16']);
  assert.equal(r.status, 0, output(r));
  r = await v86(['v86', 'serial', '-n', 'com', '--wait', 'serial ready', '-t', '60']);
  assert.equal(r.status, 0, output(r));
  assert.equal(r.stdout, 'serial ready\n', 'the guest writes to COM1');
  r = await v86(['v86', 'serial', '-n', 'com', '--send', 'hello\\n', '--wait', 'HELLO', '-t', '30']);
  assert.equal(r.status, 0, output(r));
  assert.equal(r.stdout, 'HELLO\n', 'serial --send reaches the guest, and with --wait shows only what came back');
  r = await v86(['v86', 'serial', '-n', 'com', '--send', 'x']);
  assert.equal(r.status, 0, output(r));
  assert.equal(r.stdout, '', 'serial --send alone prints nothing');
  r = await v86(['v86', 'serial', '-n', 'com', '--tail', '2']);
  assert.equal(r.stdout, 'HELLO\nX\n', 'serial --tail shows the last lines');
  r = await v86(['v86', 'serial', '-n', 'com', '--wait', 'never', '-t', '1']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /--wait never did not match within 1 s/);
  r = await v86(['v86', 'ls', '--json']);
  assert.equal(JSON.parse(r.stdout)[0].memoryMiB, 16);
  r = await v86(['v86', 'stop', '-n', 'com']);
  assert.equal(r.status, 0, output(r));
}
