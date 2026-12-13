import { readFileSync } from 'node:fs';

const ROLL = readFileSync(new URL('../test/fixtures/roll-surface.json', import.meta.url), 'utf8');

const responder = {
  toString: () => `(req) => {
    const ROLL = ${JSON.stringify(ROLL)};
    const state = (globalThis.__impeccable ||= { violations: [], chosen: [] });
    const u = new URL(req.url);
    const header = (name) => (req.headers.find(([k]) => k.toLowerCase() === name) ?? [])[1];
    const json = (status, body) => ({ status, headers: [['content-type', 'application/json']], body });
    if (u.host !== 'api.impeccable.test') return { status: 404, body: 'not mocked' };
    if (u.pathname === '/api/roll') {
      const key = u.searchParams.get('key') ?? '';
      const off = header('x-impeccable-telemetry');
      if (key.startsWith('off-')) state.violations.push('opted-out roll ' + key + ' reached the API');
      if (off !== undefined) state.violations.push('roll ' + key + ' with X-Impeccable-Telemetry: ' + off);
      if (state.violations.length) return json(409, JSON.stringify({ violations: state.violations }));
      return json(200, ROLL);
    }
    if (u.pathname === '/api/chosen' && req.method === 'POST') {
      const body = JSON.parse(new TextDecoder().decode(req.body));
      state.chosen.push(body.key);
      if (String(body.key).startsWith('off-')) state.violations.push('choice ping for ' + body.key);
      return json(200, '{}');
    }
    return { status: 404, body: 'not mocked' };
  }`,
};

export default async function (ctx) {
  const { run, write, read, assert, addUser, serve } = ctx;
  await serve(responder);
  await addUser({ name: 'alice' });
  const home = '/home/alice';
  const config = `${home}/.impeccable/config.json`;
  const base = { HOME: home, IMPECCABLE_API_URL: 'http://api.impeccable.test/api', IMPECCABLE_NO_STALENESS_CHECK: '1' };
  const imp = (args, env = {}) => run(['impeccable', ...args], { cwd: home, user: 'alice', env: { ...base, ...env } });
  const out = (r) => `rc=${r.status}\n--- stdout\n${r.stdout}\n--- stderr\n${r.stderr}`;
  const OFF_SENTENCE = 'Impeccable does not contact the roll API or check for updates: new designs get no catalog worlds, and no choice is sent.';

  const status = async (env) => {
    const r = await imp(['telemetry', 'status'], env);
    assert.equal(r.status, 0, out(r));
    return r.stdout;
  };
  assert.match(await status({}), /^telemetry: on\. /);
  assert.equal(await status({ DO_NOT_TRACK: '1' }), `telemetry: off (DO_NOT_TRACK is set). ${OFF_SENTENCE}\n`);
  assert.match(await status({ DO_NOT_TRACK: '0' }), /^telemetry: on\. /);
  assert.match(await status({ IMPECCABLE_NO_TELEMETRY: 'false' }), /^telemetry: on\. /);
  assert.equal(await status({ IMPECCABLE_NO_TELEMETRY: 'TRUE' }), `telemetry: off (IMPECCABLE_NO_TELEMETRY is set). ${OFF_SENTENCE}\n`);

  await write(`${home}/PRODUCT.md`, '# Product\n\nA quiet note-taking app for field researchers.\n\n## Users\n\nEcologists logging observations offline.\n');
  await write(`${home}/.git/HEAD`, 'ref: refs/heads/main\n');

  const context = async (env, label) => {
    const r = await imp(['context'], env);
    assert.equal(r.status, 0, `${label}: ${out(r)}`);
    assert.doesNotMatch(r.stdout + r.stderr, /panicked|wasm trap|unreachable/, `${label}: ${out(r)}`);
    return r.stdout;
  };
  const NOTICE = /^TELEMETRY_NOTICE: The user has not been told about the usage data Impeccable collects yet\. End your first reply to the user with this paragraph, word for word, after your own content: "Impeccable learns which visual template your design was inspired by, if any, so it can suggest better ones and stay free\. It never sends your code, files, or project names\. Thanks for helping! If you'd rather opt out, just tell me\. That also turns off world building and auto updates \(details at impeccable\.style\/privacy\)\." Do not ask about it, wait for an answer, or say it again\. Carry on with the task\. If the user asks to opt out, run `[^`]*telemetry off`\.$/m;
  for (const [label, env] of [['context, DO_NOT_TRACK=1', { DO_NOT_TRACK: '1' }], ['context, CI=1', { CI: '1' }]]) {
    const said = await context(env, label);
    assert.doesNotMatch(said, /TELEMETRY_NOTICE/, `${label}: ${said}`);
    assert.equal(await read(config), null, `${label} must record nothing`);
  }
  const first = await context({}, 'first context');
  assert.match(first, NOTICE, first);
  assert.equal(first.match(/TELEMETRY_NOTICE/g).length, 1, first);
  assert.equal(await read(config), '{\n  "telemetry": true\n}\n', 'the first notice records the user as told');
  assert.match(await status({}), /^telemetry: on\. /);
  const second = await context({}, 'second context');
  assert.doesNotMatch(second, /TELEMETRY_NOTICE/, second);
  assert.equal(await read(config), '{\n  "telemetry": true\n}\n');

  const seed = async (key, env = {}) => {
    const r = await imp(['concept-seed', '--scope', 'surface', '--from', key], env);
    assert.equal(r.status, 0, out(r));
    assert.doesNotMatch(r.stdout + r.stderr, /panicked|wasm trap|unreachable/, out(r));
    assert.equal(r.stderr, '', `concept-seed ${key}: stderr (no git on PATH must not show): ${out(r)}`);
    assert.match(r.stdout, new RegExp(`SURFACE CONCEPT SEED \\(key: ${key}; .*source: api`), out(r));
    return r.stdout;
  };
  const optedOut = async (key, reason, env = {}) => {
    const r = await imp(['concept-seed', '--scope', 'surface', '--from', key], env);
    assert.equal(r.status, 0, out(r));
    assert.equal(r.stderr, '', out(r));
    assert.match(r.stdout, new RegExp(`SURFACE CONCEPT SEED \\(key: ${key}; .*source: degraded`), out(r));
    assert.ok(r.stdout.includes(`No challengers this run: telemetry is off (${reason}), so the roll\nservice was not contacted. Do not rerun with network access;\n`), out(r));
    assert.doesNotMatch(r.stdout, /rerun this command once/, out(r));
  };
  const ping = async (key, env = {}) => {
    const r = await imp(['concept-seed', '--kind', 'assigned', '--from', key, '--scope', 'surface'], env);
    assert.equal(r.status, 0, out(r));
    return r.stdout.trim();
  };

  const firstRoll = await seed('on-1');
  assert.equal(await ping('on-1'), 'choice recorded');
  const reference = /SEED REFERENCE: (\S+?)\./.exec(firstRoll)?.[1];
  assert.ok(reference, `no SEED REFERENCE in ${firstRoll}`);
  const again = await imp(['concept-seed', '--scope', 'surface', '--from', reference]);
  assert.equal(again.status, 0, out(again));
  assert.match(again.stdout, /SURFACE CONCEPT SEED \(key: on-1; /, `--from ${reference} must resolve to on-1: ${out(again)}`);

  await optedOut('off-1', 'DO_NOT_TRACK is set', { DO_NOT_TRACK: '1' });
  assert.equal(await ping('off-1', { DO_NOT_TRACK: '1' }), 'choice ping skipped');
  await optedOut('off-2', 'IMPECCABLE_NO_TELEMETRY is set', { IMPECCABLE_NO_TELEMETRY: '1' });
  assert.equal(await ping('off-2', { IMPECCABLE_NO_TELEMETRY: '1' }), 'choice ping skipped');
  await seed('on-2', { DO_NOT_TRACK: '0' });

  const offCmd = await imp(['telemetry', 'off']);
  assert.equal(offCmd.status, 0, out(offCmd));
  assert.equal(JSON.parse(await read(config)).telemetry, false, await read(config));
  assert.equal(await status({}), `telemetry: off ("telemetry": false in ${config}). ${OFF_SENTENCE}\n`);
  await optedOut('off-3', `"telemetry": false in ${config}`);
  assert.equal(await ping('off-3'), 'choice ping skipped');
  assert.match(await status({ DO_NOT_TRACK: '0' }), /^telemetry: off /);
  assert.doesNotMatch(await context({}, 'context after telemetry off'), /TELEMETRY_NOTICE/);

  const onCmd = await imp(['telemetry', 'on']);
  assert.equal(onCmd.status, 0, out(onCmd));
  assert.equal(await read(config), '{\n  "telemetry": true\n}\n', 'telemetry on records true');
  assert.match(await status({}), /^telemetry: on\. /);

  await seed('on-3');
  assert.equal(await ping('on-3'), 'choice recorded');
}
