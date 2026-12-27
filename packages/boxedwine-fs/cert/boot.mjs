import { boot, spawn } from '../../boxedwine/cert/lib/engine.mjs';

export default async function (ctx) {
  const { assert } = ctx;
  const ready = await boot(ctx);
  assert.equal(ready.size, JSON.parse(await ctx.read('/node_modules/@ai-ecoverse/boxedwine-fs/package.json')).slicc.boxedwine.bytes, 'the engine reads the whole zip from OPFS');

  const version = await spawn(ctx, ['/bin/busybox', 'cat', '/version.txt', '/wineVersion.txt', '/dist.txt']);
  assert.equal(version.code, 0, JSON.stringify(version));
  assert.equal(version.stdout, '4811.0TinyCore15', 'filesystem revision 48, Wine 11.0, TinyCore 15');

  const wine = await spawn(ctx, ['/opt/wine/bin/wine', 'cmd', '/c', 'ver'], { cwd: '/home/username' });
  assert.equal(wine.code, 0, JSON.stringify(wine));
  assert.match(wine.stdout, /Microsoft Windows 10\.0\.\d+/, `cmd.exe answers ver: ${wine.stdout}`);

  const cmd = await spawn(ctx, ['/opt/wine/bin/wine', 'cmd', '/c', 'echo %USERNAME% & dir /b C:\\webgl\\wined3d.dll'], { cwd: '/home/username' });
  assert.equal(cmd.code, 0, JSON.stringify(cmd));
  assert.match(cmd.stdout, /^username ?\r?\n/, 'the prefix is /home/username/.wine, user username');
  assert.match(cmd.stdout, /wined3d\.dll\r?\n/, 'the WebGL WineD3D build is in C:\\webgl');

  const missing = await spawn(ctx, ['/opt/wine/bin/wine', 'cmd', '/c', 'dir /b C:\\no-such-dir']);
  assert.notEqual(missing.code, 0, 'NEGATIVE: dir of a missing directory fails, so the hits above come from the image');
  console.log(`boxedwine-fs: boot ${ready.ms} ms, ver ${wine.ms} ms, cmd ${cmd.ms} ms`);
}
