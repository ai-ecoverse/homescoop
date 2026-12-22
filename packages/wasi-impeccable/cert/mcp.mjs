export default async function ({ run, write, read, assert }) {
  const H = '/home/impmcp';
  const PROD = 'https://api.impeccable.style/mcp';
  const REFUSED = 'impeccable loop connect --mcp-only: needs the Impeccable MCP server; not available in this build yet';
  await write(`${H.slice(1)}/.keep`, '');
  const show = (label, r) => `${label} → rc=${r.status}\n--- stdout\n${r.stdout.slice(0, 1200)}\n--- stderr\n${r.stderr.slice(0, 1200)}`;
  const imp = (args, env = {}) => run(['impeccable', ...args], { cwd: H, env: { HOME: H, PATH: `${H}/bin:/usr/bin:/bin`, ...env } });
  const clean = (label, r) => assert.ok(!/Unknown command|Usage:|panicked|wasm trap|unreachable/.test(r.stderr), show(label, r));
  const ls = async (dir) => {
    const r = await run(['ls', '-A', dir], { cwd: H });
    assert.equal(r.status, 0, show(`ls ${dir}`, r));
    return r.stdout.split('\n').filter(Boolean).sort();
  };
  const refuses = async (label, args, env = {}) => {
    const text = await imp(['loop', 'connect', '--mcp-only', ...args], env);
    assert.equal(text.status, 1, show(label, text));
    clean(label, text);
    assert.equal(text.stdout, '', show(label, text));
    assert.equal(text.stderr, `${REFUSED}\n`, show(label, text));
    const json = await imp(['loop', 'connect', '--mcp-only', ...args, '--json'], env);
    assert.equal(json.status, 1, show(`${label} --json`, json));
    clean(`${label} --json`, json);
    assert.deepEqual(JSON.parse(json.stdout), { ok: false, error: REFUSED, agents: [] }, show(`${label} --json`, json));
  };

  await refuses('loop connect --mcp-only (no agent)', []);
  assert.deepEqual(await ls(H), ['.keep']);

  const claudeJson = `${JSON.stringify({ numStartups: 3, mcpServers: { impeccable: { type: 'http', url: PROD } } }, null, 2)}\n`;
  const codexToml = `model = "gpt-5"\n\n[mcp_servers.impeccable]\nurl = "${PROD}"\ndefault_tools_approval_mode = "approve"\n`;
  const copilotJson = `{"mcpServers":{"impeccable":{"type":"http","url":"${PROD}","tools":["*"]}},"theme":"dark"}\n`;
  for (const bin of ['claude', 'copilot', 'opencode', 'cursor-agent', 'agy']) await write(`${H.slice(1)}/bin/${bin}`, '#!/bin/sh\n');
  await write(`${H.slice(1)}/tools/codex`, '#!/bin/sh\n');
  await write(`${H.slice(1)}/.claude.json`, claudeJson);
  await write(`${H.slice(1)}/.codex/config.toml`, codexToml);
  await write(`${H.slice(1)}/.copilot/mcp-config.json`, copilotJson);
  await write(`${H.slice(1)}/xdg/opencode/.keep`, '');
  await write(`${H.slice(1)}/.gemini/config/.keep`, '');
  const agents = { IMPECCABLE_CODEX_BIN: `${H}/tools/codex`, XDG_CONFIG_HOME: `${H}/xdg` };

  for (const agent of ['claude', 'codex', 'cursor', 'copilot', 'opencode', 'antigravity']) {
    await refuses(`loop connect --mcp-only --agent ${agent}`, ['--agent', agent], agents);
  }
  await refuses('loop connect --mcp-only (six agents)', [], agents);
  await refuses('loop connect --mcp-only (staging account)', [], { ...agents, IMPECCABLE_ACCOUNT_URL: 'https://api.impeccable-staging.style/' });
  await refuses('loop connect --mcp-only (retired staging host)', [], { ...agents, IMPECCABLE_ACCOUNT_URL: 'https://api.staging.impeccable.style/' });
  assert.equal(await read(`${H}/.claude.json`), claudeJson);
  assert.equal(await read(`${H}/.codex/config.toml`), codexToml);
  assert.equal(await read(`${H}/.copilot/mcp-config.json`), copilotJson);
  assert.deepEqual(await ls(`${H}/xdg/opencode`), ['.keep']);
  assert.deepEqual(await ls(`${H}/.gemini/config`), ['.keep']);
  assert.deepEqual(await ls(H), ['.claude.json', '.codex', '.copilot', '.gemini', '.keep', 'bin', 'tools', 'xdg']);

  const unknown = await imp(['loop', 'connect', '--mcp-only', '--agent', 'gemini']);
  assert.equal(unknown.status, 1, show('loop connect --mcp-only --agent gemini', unknown));
  clean('loop connect --mcp-only --agent gemini', unknown);
  assert.equal(unknown.stderr, 'Unknown agent: gemini. Use claude, codex, cursor, copilot, opencode, antigravity.\n', show('loop connect --mcp-only --agent gemini', unknown));

  const taste = await imp(['loop', 'connect', '--mcp-only', '--taste']);
  assert.equal(taste.status, 1, show('loop connect --mcp-only --taste', taste));
  assert.match(taste.stderr, /^--mcp-only goes with loop connect \[--agent claude\|codex\|cursor\|copilot\|opencode\|antigravity\] \[--json\], and nothing else\.$/m, show('loop connect --mcp-only --taste', taste));

  const usage = await imp(['loop']);
  assert.equal(usage.status, 1, show('loop', usage));
  assert.match(usage.stderr, /^ +impeccable loop connect --mcp-only \[--agent claude\|codex\|cursor\|copilot\|opencode\|antigravity\] \[--json\]$/m, show('loop', usage));

  for (const verb of ['status', 'mcp']) {
    const r = await imp([verb]);
    assert.equal(r.status, 1, show(verb, r));
    clean(verb, r);
    assert.equal(r.stderr, `impeccable ${verb}: needs Impeccable account sign-in; not available in this build yet\n`, show(verb, r));
    assert.equal(r.stdout, '', show(verb, r));
  }
  assert.deepEqual(await ls(H), ['.claude.json', '.codex', '.copilot', '.gemini', '.keep', 'bin', 'tools', 'xdg']);

  const M = '/home/impmcpmany';
  const APP = 'Impeccable Loop.app/Contents';
  const plist = '<?xml version="1.0"?>\n<plist version="1.0"><dict><key>CFBundleShortVersionString</key><string>0.3.0</string><key>ImpeccableServer</key><string>https://api.impeccable-staging.style</string></dict></plist>\n';
  const kept = {
    [`${M}/.claude.json`]: claudeJson,
    [`${M}/.claude/settings.json`]: '{}\n',
    [`${M}/.claude-work/.claude.json`]: claudeJson,
    [`${M}/.claude-work/settings.json`]: '{"theme":"dark"}\n',
    [`${M}/.claude-home/settings.json`]: '{}\n',
    [`${M}/Applications/${APP}/Info.plist`]: plist,
    [`${M}/Applications/${APP}/MacOS/loop-hook`]: '#!/bin/sh\n',
    [`/Applications/${APP}/Info.plist`]: plist,
    [`/Applications/${APP}/MacOS/loop-hook`]: '#!/bin/sh\n',
    [`${M}/bin/claude`]: '#!/bin/sh\n',
  };
  for (const [path, text] of Object.entries(kept)) await write(path.slice(1), text);
  const accounts = { HOME: M, PATH: `${M}/bin:/usr/bin:/bin` };
  await refuses('loop connect --mcp-only (three Claude Code accounts, Loop in both Applications folders)', [], accounts);
  await refuses('loop connect --mcp-only --agent claude (three accounts)', ['--agent', 'claude'], accounts);
  await refuses('loop connect --mcp-only --agent claude (CLAUDE_CONFIG_DIR)', ['--agent', 'claude'], { ...accounts, CLAUDE_CONFIG_DIR: `${M}/.claude-work` });
  for (const [path, text] of Object.entries(kept)) assert.equal(await read(path), text, `${path} is unchanged`);
  assert.deepEqual(await ls(M), ['.claude', '.claude-home', '.claude-work', '.claude.json', 'Applications', 'bin'], 'no ~/.impeccable, no browser host manifest');
  assert.deepEqual(await ls(`${M}/.claude-home`), ['settings.json']);
  assert.deepEqual(await ls(`${M}/.claude-work`), ['.claude.json', 'settings.json']);
}
