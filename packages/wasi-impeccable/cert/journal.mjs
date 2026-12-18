export default async function ({ run, write, read, assert }) {
  const H = '/home/impjournal';
  const PROD = 'https://api.impeccable.style/mcp';
  const LOCAL = { type: 'local', command: `${H}/.impeccable/bin/mcp`, args: ['mcp'], env: { IMPECCABLE_ACCOUNT_URL: 'https://api.impeccable.style' }, tools: ['*'] };
  const REFUSED = 'impeccable loop connect --mcp-only: needs the Impeccable MCP server; not available in this build yet';
  const show = (label, r) => `${label} → rc=${r.status}\n--- stdout\n${r.stdout.slice(0, 1200)}\n--- stderr\n${r.stderr.slice(0, 1200)}`;
  const imp = (args, env = {}) => run(['impeccable', ...args], { cwd: H, env: { HOME: H, PATH: `${H}/bin:/usr/bin:/bin`, ...env } });
  const clean = (label, r) => assert.ok(!/Unknown (command|agent)|Usage:|panicked|wasm trap|unreachable/.test(r.stderr), show(label, r));
  const ls = async (dir) => {
    const r = await run(['ls', '-A', dir], { cwd: H });
    assert.equal(r.status, 0, show(`ls ${dir}`, r));
    return r.stdout.split('\n').filter(Boolean).sort();
  };
  const agents = async (label, args, env = {}) => {
    const r = await imp(['agents', ...args], env);
    assert.equal(r.status, 0, show(label, r));
    clean(label, r);
    const body = JSON.parse(r.stdout);
    assert.equal(body.ok, true, show(label, r));
    return body.result;
  };
  const spec = async (name, harness, root, entry) => {
    const path = `${H}/${name}.json`;
    await write(path.slice(1), JSON.stringify({ version: 1, owner: 'impeccable-loop', harness, root, httpMcpServers: { impeccable: entry } }));
    return path;
  };
  await write(`${H.slice(1)}/bin/copilot`, '#!/bin/sh\n');

  const mine = '{"mcpServers":{"github":{"type":"http","url":"https://example.com/mcp"}},"theme":"dark"}\n';
  await write(`${H.slice(1)}/.copilot/mcp-config.json`, mine);
  const refused = await imp(['loop', 'connect', '--mcp-only', '--agent', 'copilot']);
  assert.equal(refused.status, 1, show('loop connect --mcp-only --agent copilot', refused));
  clean('loop connect --mcp-only --agent copilot', refused);
  assert.equal(refused.stderr, `${REFUSED}\n`, show('loop connect --mcp-only --agent copilot', refused));
  assert.equal(await read(`${H}/.copilot/mcp-config.json`), mine);
  assert.deepEqual(await ls(H), ['.copilot', 'bin']);

  const copilot = await spec('copilot-spec', 'copilot', `${H}/.copilot`, LOCAL);
  assert.equal((await agents('agents apply (the local entry)', ['apply', '--spec', copilot])).state, 'applied');
  const written = await read(`${H}/.copilot/mcp-config.json`);
  assert.deepEqual(JSON.parse(written), {
    mcpServers: { github: { type: 'http', url: 'https://example.com/mcp' }, impeccable: LOCAL },
    theme: 'dark',
  }, written);
  const journals = await ls(`${H}/.impeccable/agents`);
  assert.equal(journals.length, 1, journals.join(' '));
  assert.match(journals[0], /^impeccable-loop-copilot-[0-9a-f]+\.json$/, journals.join(' '));
  assert.equal((await agents('agents apply (again)', ['apply', '--spec', copilot])).state, 'applied');
  assert.equal(await read(`${H}/.copilot/mcp-config.json`), written);

  const installs = (await agents('agents list', ['list'])).installations;
  assert.equal(installs.length, 1, JSON.stringify(installs));
  assert.equal(installs[0].owner, 'impeccable-loop', JSON.stringify(installs));
  assert.equal(installs[0].harness, 'copilot', JSON.stringify(installs));
  assert.deepEqual(installs[0].hooks, [], JSON.stringify(installs));
  assert.deepEqual(installs[0].mcpServers, ['impeccable'], JSON.stringify(installs));
  assert.deepEqual(installs[0].resources.map((x) => x.kind), ['json-entries'], JSON.stringify(installs));
  assert.equal((await agents('agents undo', ['undo', '--spec', copilot])).removed, true);
  assert.equal(await read(`${H}/.copilot/mcp-config.json`), mine);
  assert.equal((await agents('agents list after undo', ['list'])).installations.length, 0);

  const web = `{"mcpServers":{"impeccable":{"type":"http","url":"${PROD}","tools":["*"]}}}\n`;
  await write(`${H.slice(1)}/copweb/mcp-config.json`, web);
  const replace = await spec('web-spec', 'copilot', `${H}/copweb`, LOCAL);
  assert.equal((await agents('agents apply (over the web entry)', ['apply', '--spec', replace])).state, 'applied');
  assert.deepEqual(JSON.parse(await read(`${H}/copweb/mcp-config.json`)), { mcpServers: { impeccable: LOCAL } });
  assert.equal((await agents('agents undo (the web entry back)', ['undo', '--spec', replace])).removed, true);
  assert.equal(await read(`${H}/copweb/mcp-config.json`), web);

  await write(`${H.slice(1)}/xdg/opencode/.keep`, '');
  const older = await spec('opencode-spec', 'opencode', `${H}/xdg/opencode`, PROD);
  assert.equal((await agents('agents apply (an older journal URL)', ['apply', '--spec', older])).state, 'applied');
  assert.deepEqual(JSON.parse(await read(`${H}/xdg/opencode/opencode.json`)), {
    mcp: { impeccable: { type: 'remote', url: PROD, enabled: true } },
  });
  assert.equal((await agents('agents undo (an older journal URL)', ['undo', '--spec', older])).removed, true);
  assert.deepEqual(await ls(`${H}/xdg/opencode`), ['.keep']);
  assert.equal((await agents('agents list at the end', ['list'])).installations.length, 0);

  const own = { IMPECCABLE_HOME: `${H}/imphome` };
  assert.equal((await agents('agents apply (IMPECCABLE_HOME)', ['apply', '--spec', copilot], own)).state, 'applied');
  assert.equal(await read(`${H}/.copilot/mcp-config.json`), written);
  const owned = await ls(`${H}/imphome/agents`);
  assert.equal(owned.filter((n) => n.endsWith('.json')).length, 1, owned.join(' '));
  assert.match(owned.find((n) => n.endsWith('.json')), /^impeccable-loop-copilot-[0-9a-f]+\.json$/, owned.join(' '));
  assert.deepEqual((await ls(`${H}/.impeccable/agents`)).filter((n) => n.endsWith('.json')), []);
  assert.equal((await agents('agents list (IMPECCABLE_HOME)', ['list'], own)).installations.length, 1);
  assert.equal((await agents('agents list (HOME)', ['list'])).installations.length, 0);
  assert.equal((await agents('agents undo (IMPECCABLE_HOME)', ['undo', '--spec', copilot], own)).removed, true);
  assert.equal(await read(`${H}/.copilot/mcp-config.json`), mine);
  assert.deepEqual((await ls(`${H}/imphome/agents`)).filter((n) => n.endsWith('.json')), []);

  const APPROVE = 'mcp(impeccable/*)';
  await write(`${H.slice(1)}/agy/.keep`, '');
  const agy = `${H}/agy-spec.json`;
  await write(agy.slice(1), JSON.stringify({ version: 1, owner: 'impeccable-loop', harness: 'antigravity', root: `${H}/agy`, mcpApprovals: [{ server: 'impeccable', mode: 'approve' }] }));
  const settings = `${H}/agy/antigravity-cli/settings.json`;
  const plan = await agents('agents plan (Antigravity approval)', ['plan', '--spec', agy]);
  assert.deepEqual(plan.resources, [{ path: settings, change: 'create', willReformat: false }], JSON.stringify(plan));
  assert.equal((await agents('agents apply (Antigravity approval)', ['apply', '--spec', agy])).state, 'applied');
  assert.deepEqual(JSON.parse(await read(settings)), { permissions: { allow: [APPROVE] } });
  const status = await agents('agents status (Antigravity approval)', ['status', '--spec', agy]);
  assert.equal(status.installed, true, JSON.stringify(status));
  assert.deepEqual(status.resources.map((x) => [x.kind, x.path, x.state]), [['json-entries', settings, 'created']], JSON.stringify(status));
  const undone = await agents('agents undo (Antigravity approval)', ['undo', '--spec', agy]);
  assert.deepEqual([undone.removed, undone.resourcesRemoved, undone.conflicts], [true, [settings], []], JSON.stringify(undone));
  assert.deepEqual(await ls(`${H}/agy`), ['.keep']);
  const theirs = '{"permissions":{"allow":["shell(git status)"]},"theme":"dark"}\n';
  await write(settings.slice(1), theirs);
  assert.equal((await agents('agents apply (Antigravity approval beside theirs)', ['apply', '--spec', agy])).state, 'applied');
  assert.deepEqual(JSON.parse(await read(settings)), { permissions: { allow: ['shell(git status)', APPROVE] }, theme: 'dark' });
  assert.equal((await agents('agents undo (Antigravity approval beside theirs)', ['undo', '--spec', agy])).removed, true);
  assert.equal(await read(settings), theirs);

  const OC = { type: 'local', command: [`${H}/.impeccable/bin/mcp`, 'mcp'], environment: { IMPECCABLE_ACCOUNT_URL: 'https://api.impeccable.style' }, enabled: true };
  const entry = `    "impeccable": ${JSON.stringify(OC, null, 2).replace(/\n/g, '\n    ')}\n`;
  for (const [dir, blank] of [['ocempty', ''], ['ocblank', ' \n\t\n']]) {
    await write(`${H.slice(1)}/${dir}/opencode.json`, blank);
    const s = await spec(`${dir}-spec`, 'opencode', `${H}/${dir}`, OC);
    assert.equal((await agents(`agents apply (${dir}/opencode.json)`, ['apply', '--spec', s])).state, 'applied');
    assert.equal(await read(`${H}/${dir}/opencode.json`), `${JSON.stringify({ mcp: { impeccable: OC } }, null, 2)}\n`);
    assert.equal((await agents(`agents undo (${dir}/opencode.json)`, ['undo', '--spec', s])).removed, true);
    assert.equal(await read(`${H}/${dir}/opencode.json`), blank);
  }

  const jsonc = '// my opencode setup\n{\n  "$schema": "https://opencode.ai/config.json",\n  /* the theme I like */\n  "theme": "tokyonight",\n  "mcp": {\n    "mine": {"type": "local", "command": ["mine", "--port", "4000"], "enabled": true},\n    // keep mine first\n  },\n}\n';
  const tail = '  },\n}\n';
  await write(`${H.slice(1)}/occomments/opencode.json`, jsonc);
  const commented = await spec('occomments-spec', 'opencode', `${H}/occomments`, OC);
  assert.equal((await agents('agents apply (a commented opencode.json)', ['apply', '--spec', commented])).state, 'applied');
  assert.equal(await read(`${H}/occomments/opencode.json`), jsonc.replace(tail, `  \n${entry}${tail}`));
  assert.equal((await agents('agents apply again (a commented opencode.json)', ['apply', '--spec', commented])).state, 'applied');
  assert.equal(await read(`${H}/occomments/opencode.json`), jsonc.replace(tail, `  \n  \n${entry}${tail}`));
  assert.equal((await agents('agents undo (a commented opencode.json)', ['undo', '--spec', commented])).removed, true);
  assert.equal(await read(`${H}/occomments/opencode.json`), jsonc);

  const theme = '  "theme": "tokyonight",\n';
  const note = '// switched to the dark theme after connecting\n';
  await write(`${H.slice(1)}/ocedited/opencode.json`, jsonc);
  const edited = await spec('ocedited-spec', 'opencode', `${H}/ocedited`, OC);
  assert.equal((await agents('agents apply (opencode.json, edited later)', ['apply', '--spec', edited])).state, 'applied');
  await write(`${H.slice(1)}/ocedited/opencode.json`, (await read(`${H}/ocedited/opencode.json`)).replace(theme, `${theme}  ${note}`));
  const kept = await agents('agents undo (opencode.json, edited later)', ['undo', '--spec', edited]);
  assert.deepEqual([kept.removed, kept.conflicts], [true, []], JSON.stringify(kept));
  assert.equal(await read(`${H}/ocedited/opencode.json`), jsonc.replace(theme, `${theme}  ${note}`).replace('"enabled": true},\n', '"enabled": true}\n').replace(tail, `  \n${tail}`));

  const INVALID = { schemaVersion: 1, ok: false, error: { code: 'invalid_settings', message: 'Invalid MCP JSON' } };
  for (const [dir, bad] of [['ocopen', '{\n  "mcp": {\n    "mine": {"type": "local", "command": ["mine"]}\n'], ['ocunclosed', '{\n  /* unterminated\n  "theme": "tokyonight"\n}\n'], ['octwice', '{"theme": "a", "theme": "b",}\n']]) {
    await write(`${H.slice(1)}/${dir}/opencode.json`, bad);
    const s = await spec(`${dir}-spec`, 'opencode', `${H}/${dir}`, OC);
    for (const verb of ['plan', 'apply']) {
      const r = await imp(['agents', verb, '--spec', s]);
      clean(`agents ${verb} (${dir}/opencode.json)`, r);
      assert.equal(r.status, 4, show(`agents ${verb} (${dir}/opencode.json)`, r));
      assert.equal(r.stderr, '', show(`agents ${verb} (${dir}/opencode.json)`, r));
      assert.deepEqual(JSON.parse(r.stdout), INVALID, show(`agents ${verb} (${dir}/opencode.json)`, r));
      assert.equal(await read(`${H}/${dir}/opencode.json`), bad);
    }
    assert.equal((await agents(`agents status (${dir}/opencode.json)`, ['status', '--spec', s])).installed, false);
    assert.deepEqual(await agents(`agents undo (${dir}/opencode.json)`, ['undo', '--spec', s]), { removed: false, conflicts: [] });
    assert.equal(await read(`${H}/${dir}/opencode.json`), bad);
  }

  const gemini = `${H}/gemini-spec.json`;
  await write(gemini.slice(1), JSON.stringify({ version: 1, owner: 'impeccable-loop', harness: 'gemini', root: `${H}/agy` }));
  const refusedHarness = await imp(['agents', 'plan', '--spec', gemini]);
  clean('agents plan (gemini)', refusedHarness);
  assert.equal(refusedHarness.status, 2, show('agents plan (gemini)', refusedHarness));
  assert.deepEqual(JSON.parse(refusedHarness.stdout).error, { code: 'invalid_request', message: 'Only Claude Code, Codex, Grok Build, Copilot, opencode and Antigravity user installations are supported' }, show('agents plan (gemini)', refusedHarness));
  assert.equal((await agents('agents list at the very end', ['list'])).installations.length, 0);

  const left = (await ls(`${H}/.impeccable/agents`)).filter((n) => /\.(tmp|pending\.json)$|^agents\.lock$/.test(n));
  assert.deepEqual(left, [], 'temp, pending or lock files left in ~/.impeccable/agents');
}
