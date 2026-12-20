export default async function ({ run, write, read, assert }) {
  const H = '/home/impupdate';
  const site = `${H}/site`;
  const bundle = `${H}/bundle`;
  const skill = '---\nname: impeccable\nversion: 9.9.9\n---\n# impeccable\n';
  await write(`${bundle.slice(1)}/.claude/skills/impeccable/SKILL.md`, skill);
  await write(`${site.slice(1)}/.git/HEAD`, 'ref: refs/heads/main\n');
  const show = (label, r) => `${label} → rc=${r.status}\n--- stdout\n${r.stdout.slice(0, 1200)}\n--- stderr\n${r.stderr.slice(0, 800)}`;
  const env = { HOME: H, IMPECCABLE_BUNDLE_PATH: bundle, IMPECCABLE_OFFLINE: '1', CI: '1' };
  const imp = (args) => run(['impeccable', ...args], { cwd: site, env, stdin: '' });
  const ls = async (dir) => {
    const r = await run(['ls', '-A', dir], { cwd: H });
    assert.equal(r.status, 0, show(`ls ${dir}`, r));
    return r.stdout.split('\n').filter(Boolean).sort();
  };
  const installed = `${site}/.claude/skills/impeccable`;

  const install = await imp(['install', '-y', '--providers=claude', '--scope=project', '--no-hooks']);
  assert.equal(install.status, 0, show('install', install));
  assert.match(install.stdout, /^Installed impeccable into: \.claude \(project\)$/m, show('install', install));
  assert.equal(await read(`${installed}/SKILL.md`), skill);
  assert.deepEqual(await ls(installed), ['SKILL.md']);

  await write(`${bundle.slice(1)}/.claude/skills/impeccable/NEW.md`, 'new\n');
  const cases = [
    [['update', '--project', '--providers=claude', '--no-hooks'], 'npx impeccable update --project --providers=claude --no-hooks --yes'],
    [['update'], 'npx impeccable update --project --yes'],
    [['skills', 'update', '--project'], 'npx impeccable update --project --yes'],
  ];
  for (const [args, retry] of cases) {
    const label = args.join(' ');
    const r = await imp(args);
    assert.equal(r.status, 1, show(label, r));
    assert.equal(r.stderr, `Cannot prompt for confirmation because stdin is not a TTY. Re-run with \`${retry}\`.\n`, show(label, r));
    assert.match(r.stdout, /^Found skills in: \.claude$/m, show(label, r));
    assert.doesNotMatch(r.stdout, /Update skills in|Updated \d+ skill/, show(label, r));
    assert.ok(!/panicked|wasm trap|unreachable/.test(r.stderr), show(label, r));
    assert.deepEqual(await ls(installed), ['SKILL.md'], `${label}: the installed skill unchanged`);
  }

  const yes = await imp(['update', '--project', '--providers=claude', '--no-hooks', '--yes']);
  assert.equal(yes.status, 0, show('update --yes', yes));
  assert.match(yes.stdout, /^Updated 1 skill\(s\) to v9\.9\.9\.$/m, show('update --yes', yes));
  assert.deepEqual(await ls(installed), ['NEW.md', 'SKILL.md'], show('update --yes', yes));
  assert.equal(await read(`${installed}/NEW.md`), 'new\n');
}
