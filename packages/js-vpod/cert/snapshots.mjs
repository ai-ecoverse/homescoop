import { DEFAULT, HOME, asUser, output, serveRegistry } from './lib/vpod.mjs';

export default async function (ctx) {
  const { assert } = ctx;
  const vpod = await asUser(ctx);
  await serveRegistry(ctx);
  const env = { XDG_CACHE_HOME: `${HOME}/snap-cache`, XDG_STATE_HOME: `${HOME}/snap-state`, XDG_DATA_HOME: `${HOME}/snap-data` };
  const v = (argv, options = {}) => vpod(argv, { ...options, env: { ...env, ...(options.env ?? {}) } });
  const cached = `${HOME}/snap-cache/vpod/snapshots/vsnap-base-256mb.snap`;
  const imported = `${HOME}/snap-data/vpod/snapshots/mine.snap`;

  let r = await v(['vpod', 'pull', 'vsnap-base-256mb']);
  assert.equal(r.status, 0, output(r));
  r = await v(['vpod', 'import', 'mine', cached]);
  assert.equal(r.status, 0, output(r));
  assert.match(r.stderr, new RegExp(`imported mine \\(56\\.6 MiB, sha256 ${DEFAULT.sha256}\\)`));
  r = await v(['vpod', 'import', 'web', DEFAULT.url]);
  assert.equal(r.status, 0, output(r));
  assert.match(r.stderr, new RegExp(`imported web \\(56\\.6 MiB, sha256 ${DEFAULT.sha256}\\)`), 'import downloads a URL through the kernel');
  r = await v(['vpod', 'import', '../bad', cached]);
  assert.equal(r.status, 2, output(r));
  r = await v(['vpod', 'import', 'gone', `${HOME}/no-such.snap`]);
  assert.equal(r.status, 1, output(r));
  assert.match(r.stderr, /ENOENT/);

  r = await v(['vpod', 'snapshots', '--json']);
  const listed = JSON.parse(r.stdout);
  assert.deepEqual(listed.filter((s) => s.imported).map((s) => [s.id, s.sha256, s.size]), [['mine', DEFAULT.sha256, DEFAULT.size], ['web', DEFAULT.sha256, DEFAULT.size]]);

  r = await v(['vpod', 'run', '-s', 'mine', '--fresh', '-n', 'imp', 'cd /srv && uname -m']);
  assert.equal(r.status, 0, output(r));
  assert.equal(r.stdout, 'riscv64\n', 'a session boots an imported snapshot');
  r = await v(['vpod', 'run', '-n', 'imp', 'pwd']);
  assert.equal(r.stdout, '/srv\n', 'and resumes on it');
  r = await v(['vpod', 'ls', '--json']);
  assert.equal(JSON.parse(r.stdout).find((s) => s.name === 'imp').snapshot, 'mine');

  r = await v(['truncate', '-s', '4096', imported]);
  assert.equal(r.status, 0, output(r));
  r = await v(['vpod', 'run', '-n', 'imp', 'pwd']);
  assert.equal(r.status, 1, output(r));
  assert.match(r.stderr, new RegExp(`imported snapshot mine changed on disk \\(its sha256 is not ${DEFAULT.sha256}\\)`), 'an imported snapshot that changed on disk is refused');
  r = await v(['vpod', 'run', '-s', 'mine', '--fresh', '-n', 'imp2', 'true']);
  assert.equal(r.status, 1, output(r));
  assert.match(r.stderr, /imported snapshot mine changed on disk/);
  r = await v(['vpod', 'import', 'mine', cached]);
  assert.equal(r.status, 0, output(r));
  r = await v(['vpod', 'run', '-n', 'imp', 'pwd']);
  assert.equal(r.stdout, '/srv\n', 'importing the same bytes again makes the session run');

  r = await v(['vpod', 'clean']);
  assert.equal(r.status, 2, output(r));
  r = await v(['vpod', 'start', '-n', 'imp']);
  assert.equal(r.status, 0, output(r));
  r = await v(['vpod', 'clean', '--sessions']);
  assert.equal(r.status, 1, output(r));
  assert.match(r.stderr, /sessions in use: imp; nothing was removed/);
  r = await v(['vpod', 'ls', '--json']);
  assert.deepEqual(JSON.parse(r.stdout).map((s) => s.name), ['imp'], 'a refused clean removes nothing');
  r = await v(['vpod', 'stop', '-n', 'imp']);
  assert.equal(r.status, 0, output(r));
  r = await v(['vpod', 'run', '-n', 'other', 'true']);
  r = await v(['vpod', 'clean', '--sessions']);
  assert.equal(r.status, 0, output(r));
  assert.match(r.stderr, /removed 2 session\(s\)/);
  r = await v(['vpod', 'ls', '--json']);
  assert.deepEqual(JSON.parse(r.stdout), []);

  r = await v(['vpod', 'clean', '--snapshots']);
  assert.equal(r.status, 0, output(r));
  assert.match(r.stderr, /removed downloaded snapshots \(56\.6 MiB\)/);
  assert.equal(await ctx.read(cached), null);
  r = await v(['vpod', 'snapshots', '--json']);
  assert.deepEqual(JSON.parse(r.stdout).filter((s) => s.cached).map((s) => s.id), ['mine', 'web'], 'clean --snapshots keeps imported snapshots');
  r = await v(['vpod', 'run', 'true']);
  assert.equal(r.status, 0, output(r));
  assert.match(r.stderr, /downloading snapshot vsnap-base-256mb/, 'a cleaned snapshot downloads again when needed');
  await v(['vpod', 'rm', '--all']);
}
