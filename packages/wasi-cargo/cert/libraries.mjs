export default async function (ctx) {
  const { run, assert } = ctx;
  await ctx.addUser({ name: 'erin' });
  const H = '/home/erin';
  const out = (r) => `rc=${r.status}\n--- stdout\n${r.stdout.slice(-1500)}\n--- stderr\n${r.stderr.slice(-2500)}`;
  const sh = (s, cwd = H, env = {}) => run(['bash', '-c', s], { cwd, user: 'erin', env });

  let r = await sh('cargo -vV');
  assert.equal(r.status, 0, out(r));
  assert.match(r.stdout, /^libgit2: 1\.9\.8 \(sys:0\.21\.0 vendored\)$/m, `the bundled libgit2: ${out(r)}`);

  r = await sh('cargo new --vcs git outer && cd outer && cargo new inner && test -d .git/objects && test ! -e inner/.git');
  assert.equal(r.status, 0, `libgit2 creates a repository, and cargo new finds it from a folder inside: ${out(r)}`);

  r = await sh('cargo build --offline && test -s ~/.cargo/.global-cache && stat -c %U ~/.cargo/.global-cache', `${H}/outer/inner`);
  assert.equal(r.status, 0, `a build writes cargo's SQLite database: ${out(r)}`);
  assert.equal(r.stdout, 'erin\n', out(r));
  r = await sh('cargo clean gc -Zgc --max-download-age=1days --dry-run', `${H}/outer/inner`, { RUSTC_BOOTSTRAP: '1' });
  assert.equal(r.status, 0, `cargo clean gc reads the database: ${out(r)}`);
  assert.doesNotMatch(r.stderr, /failed to|malformed|not a database/, out(r));
  assert.match(r.stderr, /Summary 0 files/, out(r));
  const notices = await ctx.read('/node_modules/@ai-ecoverse/wasi-cargo/THIRD-PARTY-NOTICES.md');
  for (const [cve, commit] of [['CVE-2026-161338', '775866a8b0cc2640e487c8cea2eefb084a642273'], ['CVE-2026-161339', '106755d1166e88aeb9bb2e97647514871af46204']]) {
    assert.ok(notices.includes(`${cve}  ${commit}`), `THIRD-PARTY-NOTICES.md names upstream's fix for ${cve}`);
  }
  console.log('libraries: libgit2 1.9.8 creates and finds a repository; cargo writes its SQLite database in a build and reads it in cargo clean gc');
}
