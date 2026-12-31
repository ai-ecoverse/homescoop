export default async function ({ run, write, read, assert }) {
  const H = '/home/improles';
  const show = (label, r) => `${label} → rc=${r.status}\n--- stdout\n${r.stdout.slice(0, 2000)}\n--- stderr\n${r.stderr.slice(0, 800)}`;
  const put = (path, text) => write(`${H.slice(1)}/${path}`, text);
  const role = (skill) => `name = "impeccable_documenter"\ndeveloper_instructions = """\nRead ${skill}reference/document.md first.\n"""\n`;
  const FILE = 'agents/impeccable_documenter.toml';
  await put('bundle/.agents/skills/impeccable/SKILL.md', '---\nname: impeccable\nversion: 9.9.9\n---\n# impeccable\n');
  await put(`bundle/.codex/${FILE}`, role('.agents/skills/impeccable/'));
  for (const who of ['project', 'user', 'custom']) await put(`${who}/site/.git/HEAD`, 'ref: refs/heads/main\n');
  const imp = (who, args, extra = {}) => run(['impeccable', ...args, '--providers=agents', '--no-hooks'], {
    cwd: `${H}/${who}/site`,
    stdin: '',
    env: { HOME: `${H}/${who}`, CI: '1', IMPECCABLE_OFFLINE: '1', IMPECCABLE_NO_UPDATE_CHECK: '1', IMPECCABLE_BUNDLE_PATH: `${H}/bundle`, ...extra },
  });
  const rows = [
    ['project', '--scope=project', {}, `project/site/.codex/${FILE}`, '.agents/skills/impeccable/'],
    ['user', '--scope=user', {}, `user/.codex/${FILE}`, '~/.agents/skills/impeccable/'],
    ['custom', '--scope=user', { CODEX_HOME: `${H}/custom/codexhome` }, `custom/codexhome/${FILE}`, '~/.agents/skills/impeccable/'],
  ];
  for (const [who, scope, env, file, skill] of rows) {
    const r = await imp(who, ['install', '-y', scope], env);
    assert.equal(r.status, 0, show(`install ${scope} (${who})`, r));
    assert.equal(await read(`${H}/${file}`), role(skill), show(`${file} has the role`, r));
  }
  assert.equal(await read(`${H}/custom/.codex/${FILE}`), null, 'CODEX_HOME takes the place of ~/.codex');

  await put(`bundle/.codex/${FILE}`, `${role('.agents/skills/impeccable/')}# newer\n`);
  const update = await imp('project', ['update', '--project', '--yes']);
  assert.equal(update.status, 0, show('update', update));
  assert.match(await read(`${H}/project/site/.codex/${FILE}`), /# newer\n$/, show('update brings the new role', update));
  console.log('codex-roles: install and update write Codex\'s roles into .codex, ~/.codex or CODEX_HOME, and name the skill\'s folder for each');
}
