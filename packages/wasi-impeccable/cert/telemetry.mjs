import { readFileSync } from 'node:fs';

const ROLL = readFileSync(new URL('../test/fixtures/roll-surface.json', import.meta.url), 'utf8');

const responder = {
  toString: () => `(req) => {
    const ROLL = ${JSON.stringify(ROLL)};
    const log = (globalThis.__impeccableTelemetryNet ||= []);
    const u = new URL(req.url);
    log.push({
      method: req.method,
      host: u.host,
      path: u.pathname,
      query: [...u.searchParams],
      headers: req.headers.map(([k, v]) => [k.toLowerCase(), v]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
      body: new TextDecoder().decode(req.body),
    });
    const json = (status, body) => ({ status, headers: [['content-type', 'application/json']], body });
    let reply = { status: 404, body: 'not mocked' };
    if (u.host === 'api.impeccable.test' && req.method === 'GET' && u.pathname === '/api/roll') reply = json(200, ROLL);
    if (u.host === 'api.impeccable.test' && req.method === 'POST' && u.pathname === '/api/chosen') reply = json(200, '{}');
    if (u.host === 'api.impeccable.test' && req.method === 'GET' && u.pathname === '/api/version') reply = json(200, '{"skills":"99.0.0"}');
    return window.opfs.write('srv/impeccable-telemetry-net.json', JSON.stringify(log)).then(() => reply);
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
  const net = async () => JSON.parse((await read('/srv/impeccable-telemetry-net.json')) ?? '[]');
  const step = async (fn) => {
    const before = (await net()).length;
    const r = await fn();
    return [r, (await net()).slice(before)];
  };
  const sent = (requests) => JSON.stringify(requests.map(({ method, host, path, query }) => ({ method, host, path, query })));
  const OFF_SENTENCE = 'No choice is sent.';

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
  await write(`${home}/skill/SKILL.md`, '---\nname: impeccable\nversion: 1.0.0\n---\n# Impeccable\n');

  const context = async (env, label) => {
    const r = await imp(['context'], env);
    assert.equal(r.status, 0, `${label}: ${out(r)}`);
    assert.doesNotMatch(r.stdout + r.stderr, /panicked|wasm trap|unreachable/, `${label}: ${out(r)}`);
    return r.stdout;
  };
  const UPDATE = /^UPDATE_AVAILABLE: A newer Impeccable skill is available \(installed v1\.0\.0, latest v99\.0\.0\)\./m;
  let caches = 0;
  const updates = () => ({ IMPECCABLE_SKILL_DIR: `${home}/skill`, IMPECCABLE_UPDATE_HOST: 'http://api.impeccable.test', IMPECCABLE_UPDATE_CACHE: `${home}/update-check-${++caches}.json` });
  for (const [label, env] of [['DO_NOT_TRACK=1', { DO_NOT_TRACK: '1' }], ['IMPECCABLE_NO_TELEMETRY=1', { IMPECCABLE_NO_TELEMETRY: '1' }]]) {
    const [said, requests] = await step(() => context({ ...env, ...updates() }, `context, ${label}, a skill at v1.0.0`));
    assert.match(said, UPDATE, `an opt-out keeps the update check (${label}): ${said}`);
    assert.doesNotMatch(said, /TELEMETRY_NOTICE/, said);
    assert.equal(sent(requests), sent([{ method: 'GET', host: 'api.impeccable.test', path: '/api/version', query: [] }]), `${label}: the update check alone`);
  }

  const NOTICE = /^TELEMETRY_NOTICE: The user has not been told about the usage data Impeccable collects yet\. End your first reply to the user with this paragraph, word for word, after your own content: "Impeccable learns which visual template your design was inspired by, if any, so it can suggest better ones\. It never sends your code, files, or project names\. Thanks for helping! If you'd rather opt out, just tell me \(details at impeccable\.style\/privacy\)\." Do not ask about it, wait for an answer, or say it again\. Carry on with the task\. If the user asks to opt out, run `[^`]*telemetry off`\.$/m;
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

  const TELEMETRY_BLOCK = '\nTELEMETRY: once the round resolves, rerun this script once with\n';
  const roll = async (key, env = {}) => {
    const [r, requests] = await step(() => imp(['concept-seed', '--scope', 'surface', '--from', key], env));
    assert.equal(r.status, 0, out(r));
    assert.doesNotMatch(r.stdout + r.stderr, /panicked|wasm trap|unreachable/, out(r));
    assert.equal(r.stderr, '', `concept-seed ${key}: stderr (no git on PATH must not show): ${out(r)}`);
    return [r.stdout, requests];
  };
  const seed = async (key, env = {}) => {
    const [said, requests] = await roll(key, env);
    assert.match(said, new RegExp(`SURFACE CONCEPT SEED \\(key: ${key}; .*source: api`), said);
    assert.ok(said.includes(TELEMETRY_BLOCK), `an opted-in roll asks for the choice ping: ${said}`);
    assert.equal(requests.length, 1, sent(requests));
    return [said, requests[0]];
  };
  const ping = async (key, env = {}) => {
    const [r, requests] = await step(() => imp(['concept-seed', '--kind', 'assigned', '--from', key, '--scope', 'surface'], env));
    assert.equal(r.status, 0, out(r));
    return [r.stdout.trim(), requests];
  };

  const [firstRoll, rolled] = await seed('on-1');
  assert.equal(rolled.method, 'GET', JSON.stringify(rolled));
  assert.equal(rolled.path, '/api/roll', JSON.stringify(rolled));
  assert.equal(rolled.headers.find(([k]) => k === 'x-impeccable-telemetry'), undefined, JSON.stringify(rolled.headers));
  assert.match(rolled.headers.find(([k]) => k === 'x-impeccable-client')?.[1] ?? '', /^impeccable\/\S+$/, JSON.stringify(rolled.headers));
  const [recorded, chosen] = await ping('on-1');
  assert.equal(recorded, 'choice recorded');
  assert.equal(sent(chosen), sent([{ method: 'POST', host: 'api.impeccable.test', path: '/api/chosen', query: [] }]));
  assert.equal(JSON.parse(chosen[0].body).key, 'on-1', chosen[0].body);
  const reference = /SEED REFERENCE: (\S+?)\./.exec(firstRoll)?.[1];
  assert.ok(reference, `no SEED REFERENCE in ${firstRoll}`);
  const again = await imp(['concept-seed', '--scope', 'surface', '--from', reference]);
  assert.equal(again.status, 0, out(again));
  assert.match(again.stdout, /SURFACE CONCEPT SEED \(key: on-1; /, `--from ${reference} must resolve to on-1: ${out(again)}`);

  const keyless = (query) => query.map(([k, v]) => (k === 'key' ? [k, '<key>'] : [k, v]));
  const optedOut = async (key, env = {}) => {
    const [said, requests] = await roll(key, env);
    assert.match(said, new RegExp(`SURFACE CONCEPT SEED \\(key: ${key}; .*source: api`), `an opt-out still rolls: ${said}`);
    assert.ok(!said.includes('\nTELEMETRY: '), `an opted-out roll asks for no choice ping: ${said}`);
    assert.equal(requests.length, 1, sent(requests));
    const [req] = requests;
    assert.equal(`${req.method} ${req.host}${req.path}`, `GET api.impeccable.test/api/roll`, JSON.stringify(req));
    assert.deepEqual(req.query.find(([k]) => k === 'key'), ['key', key], JSON.stringify(req.query));
    assert.deepEqual(keyless(req.query), keyless(rolled.query), `the opted-out roll's query is the opted-in one's: ${JSON.stringify(req.query)} vs ${JSON.stringify(rolled.query)}`);
    assert.deepEqual(req.headers, rolled.headers, `the opted-out roll's headers are the opted-in one's: ${JSON.stringify(req.headers)} vs ${JSON.stringify(rolled.headers)}`);
    const [skipped, pinged] = await ping(key, env);
    assert.equal(skipped, 'choice ping skipped');
    assert.equal(sent(pinged), '[]', `an opted-out ping sends nothing: ${sent(pinged)}`);
  };

  await optedOut('off-1', { DO_NOT_TRACK: '1' });
  await optedOut('off-2', { IMPECCABLE_NO_TELEMETRY: '1' });
  await seed('on-2', { DO_NOT_TRACK: '0' });

  const OFFLINE = 'No challengers this run: IMPECCABLE_OFFLINE is set, so the roll\nservice was not contacted. Do not rerun with network access;\n';
  for (const [key, env] of [['offline-1', { IMPECCABLE_OFFLINE: '1' }], ['offline-2', { IMPECCABLE_OFFLINE: '1', DO_NOT_TRACK: '1' }]]) {
    const [said, requests] = await roll(key, env);
    assert.match(said, new RegExp(`SURFACE CONCEPT SEED \\(key: ${key}; .*source: degraded`), said);
    assert.ok(said.includes(OFFLINE), said);
    assert.doesNotMatch(said, /rerun this command once/, said);
    assert.ok(!said.includes('\nTELEMETRY: '), `an offline roll asks for no choice ping: ${said}`);
    assert.equal(sent(requests), '[]', `IMPECCABLE_OFFLINE: concept-seed contacts nothing: ${sent(requests)}`);
    const [said2, checked] = await step(() => context({ ...env, ...updates() }, `context, ${JSON.stringify(env)}, a skill at v1.0.0`));
    assert.doesNotMatch(said2, /UPDATE_AVAILABLE/, said2);
    assert.equal(sent(checked), '[]', `IMPECCABLE_OFFLINE: context contacts nothing: ${sent(checked)}`);
  }
  const [offlineSkipped, offlinePinged] = await ping('offline-2', { IMPECCABLE_OFFLINE: '1', DO_NOT_TRACK: '1' });
  assert.equal(offlineSkipped, 'choice ping skipped');
  assert.equal(sent(offlinePinged), '[]', sent(offlinePinged));

  const offCmd = await imp(['telemetry', 'off']);
  assert.equal(offCmd.status, 0, out(offCmd));
  assert.equal(JSON.parse(await read(config)).telemetry, false, await read(config));
  assert.equal(await status({}), `telemetry: off ("telemetry": false in ${config}). ${OFF_SENTENCE}\n`);
  await optedOut('off-3');
  assert.match(await status({ DO_NOT_TRACK: '0' }), /^telemetry: off /);
  assert.doesNotMatch(await context({}, 'context after telemetry off'), /TELEMETRY_NOTICE/);

  const onCmd = await imp(['telemetry', 'on']);
  assert.equal(onCmd.status, 0, out(onCmd));
  assert.equal(await read(config), '{\n  "telemetry": true\n}\n', 'telemetry on records true');
  assert.match(await status({}), /^telemetry: on\. /);

  await seed('on-3');
  assert.equal((await ping('on-3'))[0], 'choice recorded');
}
