export default async function ({ run, write, read, assert }) {
  const H = '/home/imptrust';
  const site = `${H}/site`;
  const bundle = `${H}/bundle`;
  const skill = '---\nname: impeccable\nversion: 9.9.9\n---\n# impeccable\n';
  await write(`${bundle.slice(1)}/.claude/skills/impeccable/SKILL.md`, skill);
  await write(`${site.slice(1)}/.git/HEAD`, 'ref: refs/heads/main\n');
  const show = (label, r) => `${label} → rc=${r.status}\n--- stdout\n${r.stdout.slice(0, 800)}\n--- stderr\n${r.stderr.slice(0, 800)}`;
  const env = { HOME: H, IMPECCABLE_BUNDLE_PATH: bundle, IMPECCABLE_OFFLINE: '1' };
  const imp = (args) => run(['impeccable', ...args], { cwd: site, env, stdin: '' });
  const ls = async (dir) => {
    const r = await run(['ls', '-A', dir], { cwd: H });
    assert.equal(r.status, 0, show(`ls ${dir}`, r));
    return r.stdout.split('\n').filter(Boolean).sort();
  };
  const untouched = async (label) => {
    assert.deepEqual(await ls(H), ['bundle', 'site'], label);
    assert.deepEqual(await ls(site), ['.git'], label);
    assert.deepEqual(await ls(`${site}/.git`), ['HEAD'], label);
  };
  const refused = (what) => `impeccable ${what}: needs the codex and hermes CLIs; not available in this build yet\n`;

  const cases = [
    ['hooks trust', ['hooks', 'trust']],
    ['hooks trust', ['hooks', 'trust', '--help']],
    ['hooks trust', ['hook-admin', 'trust']],
    ['install --trust-hooks', ['install', '--trust-hooks', '-y', '--providers=claude', '--scope=project']],
    ['install --trust-hooks', ['install', '-y', '--providers=claude', '--scope=project', '--no-hooks', '--trust-hooks']],
    ['update --trust-hooks', ['update', '--trust-hooks', '--yes']],
    ['skills install --trust-hooks', ['skills', 'install', '--trust-hooks', '-y', '--providers=claude']],
    ['skills update --trust-hooks', ['skills', 'update', '--trust-hooks', '--yes']],
  ];
  for (const [what, args] of cases) {
    const label = args.join(' ');
    const r = await imp(args);
    assert.equal(r.stderr, refused(what), show(label, r));
    assert.equal(r.status, 1, show(label, r));
    assert.equal(r.stdout, '', show(label, r));
    assert.ok(!/panicked|wasm trap|unreachable|Unknown action/.test(r.stderr), show(label, r));
  }
  await untouched('nothing written by hooks trust or --trust-hooks');

  for (const verb of ['install', 'update']) {
    const label = `${verb} --trust-hooks --help`;
    const r = await imp([verb, '--trust-hooks', '--help']);
    assert.equal(r.status, 0, show(label, r));
    assert.match(r.stdout, new RegExp(`^Usage: impeccable ${verb} \\[options\\]$`, 'm'), show(label, r));
    assert.match(r.stdout, /^ {2}--trust-hooks {10}Auto-enable\/trust user-level hooks across harnesses$/m, show(label, r));
    assert.equal(r.stderr, '', show(label, r));
  }
  await untouched('nothing written by --help');

  const status = await imp(['hooks', 'status']);
  assert.equal(status.status, 0, show('hooks status', status));
  assert.match(status.stdout, /^Impeccable design hook$/m, show('hooks status', status));
  assert.equal(await read(`${bundle}/.claude/skills/impeccable/SKILL.md`), skill);
}
