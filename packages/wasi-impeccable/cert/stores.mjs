export default async function ({ run, write, read, assert }) {
  const H = '/home/impstores';
  const mono = `${H}/mono`;
  const web = `${mono}/apps/web`;
  await write(`${mono.slice(1)}/package.json`, '{"name":"mono","private":true,"workspaces":["apps/*"]}\n');
  await write(`${web.slice(1)}/package.json`, '{"name":"web"}\n');
  await write(`${mono.slice(1)}/apps/docs/package.json`, '{"name":"docs"}\n');
  await write(`${web.slice(1)}/index.html`, '<!doctype html><html><body><h1>Hi</h1></body></html>\n');
  await write(`${mono.slice(1)}/report.md`, '# Review\n\nContrast is low on the hero.\n');
  const show = (label, r) => `${label} → rc=${r.status}\n--- stdout\n${r.stdout.slice(0, 900)}\n--- stderr\n${r.stderr.slice(0, 600)}`;
  const imp = (args) => run(['impeccable', ...args], { cwd: mono, env: { HOME: H } });
  const clean = (label, r) => assert.ok(!/Unknown command|Unknown option|panicked|wasm trap|unreachable/.test(r.stderr), show(label, r));
  const ls = async (dir) => {
    const r = await run(['ls', '-A', dir], { cwd: H });
    return r.status === 0 ? r.stdout.split('\n').filter(Boolean) : [];
  };
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const json = (label, r) => {
    try {
      return JSON.parse(r.stdout);
    } catch {
      assert.fail(`not one JSON document\n${show(label, r)}`);
    }
  };
  const off = (kind) => `REPORTS OFF: this project turned saved reports off (reports.enabled is false in its .impeccable config), so the ${kind} report was not saved. Carry on; nothing else changes.`;

  const saved = await imp(['critique-storage', 'write', 'apps/web/index.html', 'report.md', '--json']);
  clean('critique-storage write --json', saved);
  assert.equal(saved.status, 0, show('critique-storage write --json', saved));
  assert.equal(saved.stderr, '', show('critique-storage write --json', saved));
  const answer = json('critique-storage write --json', saved);
  assert.deepEqual(Object.keys(answer), ['path'], show('critique-storage write --json', saved));
  assert.match(answer.path, new RegExp(`^${esc(web)}/\\.impeccable/critique/[^/]+__index-html\\.md$`), show('critique-storage write --json', saved));
  const body = await read(answer.path);
  assert.match(body, /^slug: index-html$/m, body);
  assert.match(body, new RegExp(`^target_path: ${esc(web)}/index\\.html$`, 'm'), body);
  assert.match(body, /Contrast is low on the hero\./, body);
  assert.deepEqual(await ls(`${mono}/.impeccable`), [], 'the monorepo root holds no store');

  const slug = await imp(['critique-storage', 'slug', 'apps/web/index.html']);
  assert.equal(slug.status, 0, show('critique-storage slug', slug));
  assert.equal(slug.stdout, 'index-html\n', show('critique-storage slug', slug));

  const latest = await imp(['critique-storage', 'latest', 'apps/web/index.html']);
  assert.equal(latest.status, 0, show('critique-storage latest', latest));
  assert.match(latest.stdout, /^slug: index-html$/m, show('critique-storage latest', latest));
  assert.match(latest.stdout, /Contrast is low on the hero\./, show('critique-storage latest', latest));

  await write(`${web.slice(1)}/.impeccable/config.json`, '{"reports":{"enabled":false}}\n');
  const offCritique = await imp(['critique-storage', 'write', 'apps/web/index.html', 'report.md', '--json']);
  clean('critique-storage write --json, reports off', offCritique);
  assert.equal(offCritique.status, 0, show('critique-storage write --json, reports off', offCritique));
  assert.deepEqual(json('critique-storage write --json, reports off', offCritique), { saved: false, reportsOff: true, message: off('critique') }, show('critique-storage write --json, reports off', offCritique));
  const offAudit = await imp(['audit-storage', 'write', 'apps/web', 'report.md', '--json']);
  clean('audit-storage write apps/web --json, reports off', offAudit);
  assert.equal(offAudit.status, 0, show('audit-storage write apps/web --json, reports off', offAudit));
  assert.deepEqual(json('audit-storage write apps/web --json, reports off', offAudit), { saved: false, reportsOff: true, message: off('audit') }, show('audit-storage write apps/web --json, reports off', offAudit));
  assert.equal((await ls(`${web}/.impeccable/critique`)).filter((n) => n.endsWith('.md')).length, 1);
  assert.deepEqual(await ls(`${web}/.impeccable/audit`), []);

  const audit = await imp(['audit-storage', 'write', '.', 'report.md', '-json']);
  clean('audit-storage write . -json', audit);
  assert.equal(audit.status, 0, show('audit-storage write . -json', audit));
  const auditAnswer = json('audit-storage write . -json', audit);
  assert.deepEqual(Object.keys(auditAnswer), ['path'], show('audit-storage write . -json', audit));
  assert.match(auditAnswer.path, new RegExp(`^${esc(mono)}/\\.impeccable/audit/[^/]+__project\\.md$`), show('audit-storage write . -json', audit));

  for (const args of [['taste'], ['taste', '--focus', 'web'], ['taste', 'note', 'Warm neutrals'], ['critique-frames']]) {
    const label = args.join(' ');
    const r = await imp(args);
    clean(label, r);
    assert.equal(r.status, 1, show(label, r));
    assert.equal(r.stdout, '', show(label, r));
    assert.equal(r.stderr, `impeccable ${args[0]}: needs Impeccable account sign-in; not available in this build yet\n`, show(label, r));
  }

  for (const args of [['context', '--focus', 'print'], ['context', '--focus']]) {
    const label = args.join(' ');
    const r = await imp(args);
    assert.equal(r.status, 1, show(label, r));
    assert.equal(r.stdout, '', show(label, r));
    assert.equal(r.stderr, '--focus must be web, slides or motion.\n', show(label, r));
  }
  const focused = await imp(['context', '--focus=web', '--target', 'apps/web']);
  clean('context --focus=web', focused);
  assert.equal(focused.status, 0, show('context --focus=web', focused));
  const resolved = /^RESOLVED_CONTEXT: (\{.*\})$/m.exec(focused.stdout);
  assert.ok(resolved, show('context --focus=web', focused));
  assert.equal(JSON.parse(resolved[1]).targetPath, 'apps/web', show('context --focus=web', focused));
  assert.equal(JSON.parse(resolved[1]).targetExists, true, show('context --focus=web', focused));

  const quiet = await imp(['foundations', 'apps/web', '--quiet']);
  clean('foundations --quiet', quiet);
  assert.equal(quiet.status, 0, show('foundations --quiet', quiet));
  assert.match(quiet.stdout, /^Foundations: \d+ of \d+ in place$/m, show('foundations --quiet', quiet));
  const github = await imp(['foundations', '--github', '--json']);
  clean('foundations --github --json', github);
  assert.equal(github.status, 0, show('foundations --github --json', github));
  const roadmap = json('foundations --github --json', github);
  assert.deepEqual(Object.keys(roadmap).sort(), ['items', 'next'], show('foundations --github --json', github));

  const help = await imp(['--help']);
  assert.equal(help.status, 0, show('--help', help));
  assert.match(help.stdout, /^ {2}context +Read project context and task-focused taste$/m, show('--help', help));
  assert.doesNotMatch(help.stdout, /^ {2}taste /m, show('--help', help));

  assert.deepEqual((await ls(H)).sort(), ['.impeccable', 'mono'], 'only context writes in $HOME');
  assert.deepEqual(await ls(`${H}/.impeccable`), ['config.json'], 'only context writes in $HOME');
  assert.equal(await read(`${H}/.impeccable/config.json`), '{\n  "telemetry": true\n}\n', "context's usage-data notice marker");
}
