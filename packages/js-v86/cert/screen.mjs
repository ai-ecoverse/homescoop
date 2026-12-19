import { ECHO, MODE13, SECTORS, sha256 as imageSha } from './lib/images.mjs';
import { HOME, asUser, output, png } from './lib/v86.mjs';

export default async function (ctx) {
  const { assert } = ctx;
  const v86 = await asUser(ctx);
  assert.equal(imageSha(MODE13), SECTORS.mode13);
  await ctx.write(`${HOME}/mode13.img`, MODE13);
  await ctx.write(`${HOME}/echo.img`, ECHO);

  let r = await v86(['v86', 'start', '-n', 'gfx', '-fda', 'mode13.img']);
  assert.equal(r.status, 0, output(r));
  let shot;
  for (let i = 0; i < 100; i++) {
    r = await v86(['v86', 'screenshot', '-n', 'gfx', 'shots/gfx.png']);
    assert.equal(r.status, 0, output(r));
    if (/320x200 PNG \(graphics mode\)/.test(r.stderr)) {
      shot = png(await ctx.readBytes(`${HOME}/shots/gfx.png`));
      if (shot.pixel(160, 100)[0] === 168) break;
    }
    await new Promise((done) => setTimeout(done, 200));
  }
  assert.match(r.stderr, /shots\/gfx\.png: 320x200 PNG \(graphics mode\), \d+ bytes/);
  assert.equal(shot.width, 320);
  assert.equal(shot.height, 200);
  for (const [x, y] of [[0, 0], [160, 100], [319, 199]]) assert.deepEqual(shot.pixel(x, y), [168, 0, 0], `pixel ${x},${y} is VGA palette colour 4, the colour the guest filled mode 13h with`);
  r = await v86(['v86', 'text', '-n', 'gfx']);
  assert.equal(r.status, 0, output(r));
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /the screen is in graphics mode; v86 screenshot shows it/);
  await v86(['v86', 'stop', '-n', 'gfx']);

  r = await v86(['v86', 'start', '-n', 'txt', '-fda', 'echo.img']);
  assert.equal(r.status, 0, output(r));
  r = await v86(['v86', 'text', '-n', 'txt', '--wait', 'ready>$', '-t', '60']);
  assert.equal(r.status, 0, output(r));
  r = await v86(['v86', 'screenshot', '-n', 'txt', 'text.png']);
  assert.equal(r.status, 0, output(r));
  assert.match(r.stderr, /text\.png: 720x400 PNG \(text mode\)/);
  const text = png(await ctx.readBytes(`${HOME}/text.png`));
  assert.equal(text.width, 720);
  assert.equal(text.height, 400);
  let lit = 0;
  for (let y = 0; y < 48; y++) for (let x = 0; x < 720; x++) if (text.pixel(x, y)[0] > 64) lit++;
  assert.ok(lit > 200, `the first three text rows are drawn (${lit} lit pixels)`);
  let dark = 0;
  for (let y = 300; y < 400; y++) for (let x = 0; x < 720; x++) if (text.pixel(x, y)[0] > 64) dark++;
  assert.equal(dark, 0, 'the empty rows stay black');
  await v86(['v86', 'stop', '-n', 'txt']);
}
