export default async function ({ run, write, read, assert }) {
  const H = '/home/imphooks';
  const show = (label, r) => `${label} → rc=${r.status}\n--- stdout\n${r.stdout.slice(0, 2000)}\n--- stderr\n${r.stderr.slice(0, 800)}`;
  const put = (path, text) => write(`${H.slice(1)}/${path}`, text);
  await put('bundle/.claude/skills/impeccable/SKILL.md', '---\nname: impeccable\nversion: 9.9.9\n---\n# impeccable\n');
  await put('bundle/.claude/settings.json', JSON.stringify({ hooks: { PostToolUse: [{ matcher: 'Edit|Write|MultiEdit', hooks: [{ type: 'command', command: '"$CLAUDE_PROJECT_DIR/.claude/skills/impeccable/scripts/impeccable" hook' }] }] } }));
  for (const who of ['asked', 'yes', 'project']) {
    await put(`${who}/.claude/.keep`, '');
    await put(`${who}/site/.git/HEAD`, 'ref: refs/heads/main\n');
  }
  const install = async (who, args) => {
    const r = await run(['impeccable', 'install', '--providers=claude', ...args], { cwd: `${H}/${who}/site`, stdin: '', env: { HOME: `${H}/${who}`, CI: '1', IMPECCABLE_OFFLINE: '1', IMPECCABLE_NO_UPDATE_CHECK: '1', IMPECCABLE_BUNDLE_PATH: `${H}/bundle` } });
    assert.equal(r.status, 0, show(`install ${args.join(' ')}`, r));
    return r;
  };
  const SKIPPED = /^Skipped the design hook: /m;
  const asked = await install('asked', ['--scope=user']);
  assert.match(asked.stdout, SKIPPED, show('install --scope=user without -y', asked));
  assert.equal(await read(`${H}/asked/.claude/settings.json`), null, 'the user settings stay as they are');
  assert.match(await read(`${H}/asked/.claude/skills/impeccable/SKILL.md`), /version: 9\.9\.9/, 'the skill itself is installed');
  const yes = await install('yes', ['--scope=user', '-y']);
  assert.doesNotMatch(yes.stdout, SKIPPED, show('install --scope=user -y', yes));
  assert.match(await read(`${H}/yes/.claude/settings.json`), /impeccable/, 'with -y the hook is in the user settings');
  const project = await install('project', ['--scope=project']);
  assert.doesNotMatch(project.stdout, SKIPPED, show('install --scope=project', project));
  assert.equal(await read(`${H}/project/.claude/settings.json`), null, 'a project install leaves the user settings alone');
  console.log('user-hooks: install for all projects writes the design hook into the user settings only with -y');
}
