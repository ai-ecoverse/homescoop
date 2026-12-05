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
  const agents = async (label, args) => {
    const r = await imp(['agents', ...args]);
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

  const left = (await ls(`${H}/.impeccable/agents`)).filter((n) => /\.(tmp|pending\.json)$|^agents\.lock$/.test(n));
  assert.deepEqual(left, [], 'temp, pending or lock files left in ~/.impeccable/agents');
}
