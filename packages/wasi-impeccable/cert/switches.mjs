export default async function ({ run, write, read, assert }) {
  const H = '/home/impswitch';
  const site = `${H}/site`;
  const CLAUDE = "# Mine\n\nKeep it short.\n\n<!-- impeccable start -->\nFor design or UI work, use the impeccable skill (/impeccable).\nUse DESIGN.md's tokens and components, not one-off colors, sizes or components.\n<!-- impeccable end -->\n";
  const CODEX = '# Codex rules\n\n<!-- impeccable:taste -->\nold wording\n<!-- /impeccable:taste -->\n';
  const COPILOT = '<!-- impeccable start -->\nbroken\n';
  const OVERRIDE = '<!-- impeccable start -->\nWrite interface copy in the voice PRODUCT.md describes.\n<!-- impeccable end -->\n';
  await write(`${site.slice(1)}/package.json`, '{"name":"site","private":true}\n');
  await write(`${site.slice(1)}/.git/HEAD`, 'ref: refs/heads/main\n');
  const show = (label, r) => `${label} → rc=${r.status}\n--- stdout\n${r.stdout.slice(0, 2000)}\n--- stderr\n${r.stderr.slice(0, 1500)}`;
  const imp = (args, env = {}) => run(['impeccable', ...args], { cwd: site, env: { HOME: H, IMPECCABLE_NO_UPDATE_CHECK: '1', IMPECCABLE_NO_TELEMETRY: '1', ...env } });
  const clean = (label, r) => assert.ok(!/Unknown command|panicked|wasm trap|unreachable/.test(r.stderr), show(label, r));
  const ok = async (label, args, env) => {
    const r = await imp(args, env);
    clean(label, r);
    assert.equal(r.status, 0, show(label, r));
    assert.equal(r.stderr, '', show(label, r));
    return r.stdout;
  };

  assert.equal(await ok('switches (no agent)', ['switches']), "No agent's user-level rule file found.\n");
  const init = await imp(['init']);
  clean('init', init);
  assert.equal(init.status, 1, show('init', init));
  assert.equal(init.stdout, '', show('init', init));
  assert.equal(init.stderr, "\"init\" is not a CLI command. Type /impeccable init in your AI coding agent's chat (Claude Code, Grok Build, Codex, ...), not in this terminal.\n", show('init', init));

  await write(`${H.slice(1)}/.claude/CLAUDE.md`, CLAUDE);
  await write(`${H.slice(1)}/.codex/AGENTS.md`, CODEX);
  await write(`${H.slice(1)}/.gemini/settings.json`, '{}\n');
  await write(`${H.slice(1)}/.copilot/copilot-instructions.md`, COPILOT);
  await write(`${H.slice(1)}/.cursor/mcp.json`, '{}\n');
  await write(`${H.slice(1)}/codexhome/AGENTS.override.md`, OVERRIDE);
  await write(`${H.slice(1)}/.config/opencode/opencode.json`, '{}\n');
  const listed = [
    'Codex (~/.codex/AGENTS.md): taste',
    'Gemini CLI (~/.gemini/GEMINI.md): none',
    'GitHub Copilot (~/.copilot/copilot-instructions.md): unreadable, its Impeccable markers are duplicated or unbalanced',
    'opencode (~/.config/opencode/AGENTS.md): none',
    'Claude Code (SessionStart hook in ~/.claude/settings.json): none',
  ];
  assert.equal(await ok('switches', ['switches']), `${listed.join('\n')}\n`);
  assert.equal(
    await ok('switches (CODEX_HOME)', ['switches'], { CODEX_HOME: `${H}/codexhome` }),
    `${['Codex (~/codexhome/AGENTS.override.md): voice', ...listed.slice(1)].join('\n')}\n`,
  );
  assert.equal(await read(`${H}/.claude/CLAUDE.md`), CLAUDE);
  assert.equal(await read(`${H}/.codex/AGENTS.md`), CODEX);
  assert.equal(await read(`${H}/.copilot/copilot-instructions.md`), COPILOT);
  assert.equal(await read(`${H}/.gemini/GEMINI.md`), null);
  assert.equal(await read(`${H}/.config/opencode/AGENTS.md`), null);
  assert.equal(await read(`${site}/.cursor/rules/impeccable.mdc`), null);

  const catalog = JSON.parse(await ok('switches --catalog', ['switches', '--catalog']));
  assert.equal(catalog.schema, 1, JSON.stringify(catalog));
  assert.equal(catalog.start, '<!-- impeccable start -->', JSON.stringify(catalog));
  assert.equal(catalog.end, '<!-- impeccable end -->', JSON.stringify(catalog));
  assert.deepEqual(catalog.switches.map((s) => s.id), ['use', 'taste', 'wide', 'browser', 'system', 'critique', 'loop', 'voice', 'a11y'], JSON.stringify(catalog));
  assert.deepEqual(catalog.switches[0], { id: 'use', label: 'Use Impeccable for design work', line: 'For design or UI work, use the impeccable skill (/impeccable).' }, JSON.stringify(catalog));
  for (const s of catalog.switches) assert.ok(s.label && s.line && !s.line.includes('\n'), JSON.stringify(s));

  const usage = await imp(['switches', '--all']);
  clean('switches --all', usage);
  assert.equal(usage.status, 2, show('switches --all', usage));
  assert.equal(usage.stderr, 'Usage: impeccable switches [--catalog]\n', show('switches --all', usage));

  for (const [args, reason] of [
    [['shot', 'index.html'], 'needs browser capture'],
    [['shot', 'https://example.com/', '--full'], 'needs browser capture'],
    [['first-viewport', 'index.html', '--thesis', 'h1', '--action', 'a'], 'needs browser capture'],
    [['mcp'], 'needs Impeccable account sign-in'],
    [['switches-refresh'], 'needs Impeccable account sign-in'],
  ]) {
    const r = await imp(args);
    clean(args.join(' '), r);
    assert.equal(r.status, 1, show(args.join(' '), r));
    assert.equal(r.stdout, '', show(args.join(' '), r));
    assert.equal(r.stderr, `impeccable ${args[0]}: ${reason}; not available in this build yet\n`, show(args.join(' '), r));
  }
  const running = await imp(['agents', 'running', '--json']);
  clean('agents running --json', running);
  assert.equal(running.status, 1, show('agents running --json', running));
  assert.equal(running.stdout, '', show('agents running --json', running));
  assert.equal(running.stderr, 'impeccable agents running: needs the Impeccable MCP server; not available in this build yet\n', show('agents running --json', running));
  assert.equal(await read(`${site}/.impeccable/shots/1440x900.png`), null);

  const PREV_LOOP = 'Ask the person through Loop: loop.post (Impeccable) for decisions, approvals and steps only they can do, not chat or a question tool.';
  const LOOP_40 = `${PREV_LOOP} If you start a dev server for a local site the person wants to iterate on, run impeccable designer, or better, have a dedicated sub-agent run it and take their design requests through Loop.`;
  const LOOP_51 = `${PREV_LOOP} In Claude Code or Antigravity, when you start a dev server for a web app the person wants to iterate on, also run npx impeccable designer --wait in the background; do what it prints, then run it again.`;
  const OLD_LOOP = 'Ask the person through Loop: needs_you.post (Impeccable) for decisions, approvals and steps only they can do, not chat or a question tool.';
  assert.deepEqual(catalog.switches.find((s) => s.id === 'loop'), { id: 'loop', label: 'Ask through Loop', line: PREV_LOOP }, JSON.stringify(catalog));
  const LOOP_CLAUDE = `<!-- impeccable start -->\n${PREV_LOOP}\n<!-- impeccable end -->\n`;
  const LOOP_CODEX = `<!-- impeccable start -->\n${LOOP_40}\n<!-- impeccable end -->\n`;
  const LOOP_COPILOT = `<!-- impeccable start -->\n${OLD_LOOP}\n<!-- impeccable end -->\n`;
  const LOOP_OPENCODE = `<!-- impeccable start -->\n${LOOP_51}\n<!-- impeccable end -->\n`;
  await write(`${H.slice(1)}/.claude/CLAUDE.md`, LOOP_CLAUDE);
  await write(`${H.slice(1)}/.codex/AGENTS.md`, LOOP_CODEX);
  await write(`${H.slice(1)}/.copilot/copilot-instructions.md`, LOOP_COPILOT);
  await write(`${H.slice(1)}/.config/opencode/AGENTS.md`, LOOP_OPENCODE);
  assert.equal(
    await ok('switches (loop lines)', ['switches']),
    `${['Codex (~/.codex/AGENTS.md): loop', listed[1], 'GitHub Copilot (~/.copilot/copilot-instructions.md): loop', 'opencode (~/.config/opencode/AGENTS.md): loop', listed.at(-1)].join('\n')}\n`,
  );
  assert.equal(await read(`${H}/.claude/CLAUDE.md`), LOOP_CLAUDE);
  assert.equal(await read(`${H}/.codex/AGENTS.md`), LOOP_CODEX);
  assert.equal(await read(`${H}/.copilot/copilot-instructions.md`), LOOP_COPILOT);
  assert.equal(await read(`${H}/.config/opencode/AGENTS.md`), LOOP_OPENCODE);
}
