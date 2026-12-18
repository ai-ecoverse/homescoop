import { DEFAULT, HOME, asUser, output, serveRegistry } from './lib/vpod.mjs';

export default async function (ctx) {
  const { assert } = ctx;
  const vpod = await asUser(ctx);
  const cache = `${HOME}/checksum-cache`;
  const env = { XDG_CACHE_HOME: cache };
  const cached = `${cache}/vpod/snapshots/vsnap-base-256mb.snap`;

  await serveRegistry(ctx, 'flip');
  let r = await vpod(['vpod', 'pull', 'vsnap-base-256mb'], { env });
  assert.equal(r.status, 1, output(r));
  assert.match(r.stderr, new RegExp(`snapshot vsnap-base-256mb: sha256 mismatch \\(got [0-9a-f]{64}, want ${DEFAULT.sha256}\\); nothing was cached`));
  assert.equal(await ctx.read(cached), null, 'a download with one byte changed is refused and nothing is cached');

  await serveRegistry(ctx, 'short');
  r = await vpod(['vpod', 'run', 'true'], { env: { ...env, XDG_STATE_HOME: `${HOME}/checksum-state` } });
  assert.equal(r.status, 1, output(r));
  assert.match(r.stderr, new RegExp(`snapshot vsnap-base-256mb: got ${DEFAULT.size - 1} bytes, want ${DEFAULT.size}; nothing was cached`));
  assert.equal(await ctx.read(cached), null, 'a short download is refused');

  await serveRegistry(ctx, 'refuse');
  r = await vpod(['vpod', 'pull', 'vsnap-base-256mb'], { env });
  assert.equal(r.status, 1, output(r));
  assert.match(r.stderr, /downloading vsnap-base-256mb failed: HTTP 503/);

  await serveRegistry(ctx, 'pass');
  r = await vpod(['vpod', 'pull', 'vsnap-base-256mb'], { env });
  assert.equal(r.status, 0, output(r));
  assert.match(r.stderr, new RegExp(`vsnap-base-256mb is cached \\(56\\.6 MiB, sha256 ${DEFAULT.sha256}\\)`));

  await ctx.write(cached, 'not a snapshot');
  await serveRegistry(ctx, 'flip');
  r = await vpod(['vpod', 'pull', 'vsnap-base-256mb'], { env });
  assert.equal(r.status, 1, output(r));
  assert.match(r.stderr, /sha256 mismatch/, 'a cached file that changed is dropped and downloaded again, and checked again');
  assert.equal(await ctx.read(cached), null);
  await serveRegistry(ctx, 'pass');
}
