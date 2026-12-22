const concept = (lines, body = 'Body.') => `---\ntitle: x\ndescription: x\n${lines}---\n\n${body}\n`;
const concepts = {
  'tables/orders': concept('type: Table\ntags: [sales, sales, eu]\nverified: {by: "human:ana", at: 2026-01-02T03:04:05Z}\nstale_after: 2999-01-01T00:00:00Z\n'),
  'tables/old': concept('type: Table\ntags: [sales]\nstatus: deprecated\nverified: {by: "process:nightly", at: 2026-01-02T03:04:05Z}\nstale_after: 2020-01-01T00:00:00Z\n'),
  'playbooks/refund': concept('type: Playbook\ntags: [eu]\nstatus: draft\nstale_after: 2020-01-01\n'),
  'playbooks/ship': concept('type: Playbook\ntags: [eu]\nstatus: stable\n', 'Ship it.[^policy]\n\n[^policy]: Policy'),
};

export default async function (ctx) {
  const { run, write, assert } = ctx;
  const out = (r) => `rc=${r.status}\n${r.stdout.slice(0, 2000)}\n${r.stderr.slice(0, 2000)}`;
  const okf = async (...args) => {
    const r = await run(['okf', ...args]);
    assert.equal(r.status, 0, `okf ${args.join(' ')}: ${out(r)}`);
    assert.equal(r.stderr, '', `okf ${args.join(' ')}: ${out(r)}`);
    return JSON.parse(r.stdout);
  };
  const usage = async (args, message) => {
    const r = await run(['okf', ...args]);
    assert.equal(r.status, 4, `okf ${args.join(' ')} is a usage error: ${out(r)}`);
    assert.equal(JSON.parse(r.stdout).error.reason, 'usageError', out(r));
    assert.match(r.stderr, message, out(r));
  };

  const drafts = '/home/app/drafts';
  const layouts = {
    Table: /^# Schema\n\n\| Column \| Type \| Description \|$/m,
    Playbook: /^# Trigger$[^]*^# Steps$/m,
    'Meeting Note': /^# Context$[^]*^# Decisions$[^]*^# Next steps$/m,
    'Attested Computation': /^runtime: REPLACE_WITH_APPROVED_RUNTIME$[^]*^# Computation$/m,
    'Data: Contract': /^# Context$[^]*^# Details$/m,
  };
  for (const [type, body] of Object.entries(layouts)) {
    const { command, markdown } = await okf('template', '--type', type);
    assert.equal(command, 'template');
    assert.ok(markdown.startsWith(`---\ntype: "${type}"\n`), markdown);
    assert.match(markdown, /^status: draft$/m, markdown);
    assert.match(markdown, body, markdown);
    await write(`${drafts}/${type.replace(/\W+/g, '-').toLowerCase()}.md`, markdown);
  }
  const standard = (await okf('template')).markdown;
  assert.ok(standard.startsWith('---\ntype: "Reference"\n'), standard);
  await write(`${drafts}/reference.md`, standard);
  const checked = await okf('validate', drafts);
  assert.deepEqual([checked.valid, checked.errors, checked.warnings], [true, 0, 0], JSON.stringify(checked));
  assert.equal((await okf('list', drafts)).concepts.length, 6);
  for (const args of [['Table'], ['--type'], ['--type', ' '], ['--type', 'Table', 'x'], ['--type', 'a\nb']]) {
    await usage(['template', ...args], /usage: okf template \[--type <name>\]/);
  }

  const bundle = '/home/app/lifecycle';
  for (const [id, text] of Object.entries(concepts)) await write(`${bundle}/${id}.md`, text);
  assert.deepEqual(await okf('describe', bundle), {
    command: 'describe',
    bundle,
    concepts: 4,
    types: { Playbook: 2, Table: 2 },
    tags: { eu: 3, sales: 2 },
    status: { deprecated: 1, draft: 1, stable: 2 },
    trust: { 'human-reviewed': 1, 'machine-confirmed': 1, unverified: 2 },
  });
  await usage(['describe'], /usage: okf describe <bundle>/);
  await usage(['describe', bundle, bundle], /usage: okf describe <bundle>/);

  const search = async (...filters) => (await okf('search', bundle, ...filters)).results.map((c) => c.id).sort();
  assert.deepEqual(await search('--status', 'stable'), ['playbooks/ship', 'tables/orders']);
  assert.deepEqual(await search('--status', 'draft'), ['playbooks/refund']);
  assert.deepEqual(await search('--status', 'deprecated'), ['tables/old']);
  assert.deepEqual(await search('--stale'), ['playbooks/refund', 'tables/old']);
  assert.deepEqual(await search('--stale', '--status', 'draft'), ['playbooks/refund']);
  assert.deepEqual(await search('--stale', '--tag', 'sales'), ['tables/old']);
  assert.deepEqual(await search('--stale', '--status', 'stable'), []);
  for (const args of [['--status', 'retired'], ['--status', 'Draft'], ['--status']]) {
    await usage(['search', bundle, ...args], /--status requires draft, stable or deprecated/);
  }

  const loose = await okf('validate', bundle);
  assert.ok(!loose.findings.some((f) => f.rule === 'okf/sources/footnote-unmatched'), JSON.stringify(loose));
  const strict = await okf('validate', bundle, '--strict-citations');
  const unmatched = strict.findings.filter((f) => f.rule === 'okf/sources/footnote-unmatched');
  assert.deepEqual(unmatched.map((f) => [f.concept_id, f.severity]), [['playbooks/ship', 'WARN']], JSON.stringify(strict));
  assert.match(unmatched[0].suggestion, /Match the footnote label to a stable sources\[\]\.id/);
  assert.equal(strict.warnings, loose.warnings + 1);
  const failing = await run(['okf', 'lint', bundle, '--strict-citations', '--promote', 'okf/sources/footnote-unmatched']);
  assert.equal(failing.status, 1, out(failing));

  const all = await okf('schema');
  const names = all.commands.map((c) => c.name);
  for (const name of ['describe', 'template', 'search', 'index']) {
    assert.ok(names.includes(name), `okf schema lists ${name}: ${names}`);
    assert.deepEqual(await okf('schema', name), all.commands.find((c) => c.name === name));
  }
  const command = (name) => all.commands.find((c) => c.name === name);
  assert.deepEqual(command('search').flags.find((f) => f.name === 'status').values, ['deprecated', 'draft', 'stable']);
  assert.ok(command('search').flags.some((f) => f.name === 'stale'));
  assert.ok(command('index').flags.some((f) => f.name === 'dry-run'));
  assert.deepEqual(command('index').side_effects, { writes_files: true, overwrites_existing: true, targets: ['index.md', '**/index.md'], unless: '--dry-run' });
  assert.equal(command('template').side_effects, undefined);

  const fields = await okf('schema', 'concept');
  assert.equal(fields.okf_version, '0.2');
  assert.deepEqual(fields.required, ['type']);
  assert.deepEqual(fields.fields.status, { default: 'stable', enum: ['deprecated', 'draft', 'stable'] });
  const example = '/home/app/example';
  await write(`${example}/claim.md`, fields.citation.example);
  const cited = await okf('validate', example, '--strict-citations');
  assert.ok(!cited.findings.some((f) => f.rule.startsWith('okf/sources/')), `the citation example passes its own check: ${JSON.stringify(cited)}`);

  const { rules } = await okf('schema', 'rules');
  const promote = (await okf('schema', 'validate')).flags.find((f) => f.name === 'promote').values;
  assert.deepEqual(rules.map((x) => x.id), promote);
  assert.ok(rules.every((x) => x.description && ['ERROR', 'WARN'].includes(x.severity)), JSON.stringify(rules));
  assert.equal(rules.find((x) => x.id === 'okf/frontmatter/type-required').severity, 'ERROR');
  assert.equal(rules.find((x) => x.id === 'okf/lifecycle/stale').severity, 'WARN');
  assert.match(rules.find((x) => x.id === 'okf/lifecycle/status-invalid').suggestion, /Choose draft, stable or deprecated/);
  await usage(['schema', 'nope'], /unknown command "nope"/);
  await usage(['schema', 'concept', 'rules'], /usage: okf schema \[command\|concept\|rules\]/);
  console.log(`authoring: ${Object.keys(layouts).length + 1} template drafts validate with no warnings; describe counts types, tags, status and trust; search --status and --stale filter, a bad status is rc 4; --strict-citations warns; schema has the commands, the concept fields and ${rules.length} rules`);
}
