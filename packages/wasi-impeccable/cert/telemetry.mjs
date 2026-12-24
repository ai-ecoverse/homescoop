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
  const ANSWERED = (on) => `{\n  "telemetry": ${on},\n  "telemetryAnswered": 1\n}\n`;

  const status = async (env) => {
    const r = await imp(['telemetry', 'status'], env);
    assert.equal(r.status, 0, out(r));
    return r.stdout;
  };
  const UNSET = /^telemetry: not set yet\. Nothing is sent until you answer World Builder's question, or run `(\S(?:.*\S)?) telemetry on` \/ `\1 telemetry off`\. Details: https:\/\/impeccable\.style\/privacy\n$/;
  assert.match(await status({}), UNSET);
  assert.equal(await status({ DO_NOT_TRACK: '1' }), `telemetry: off (DO_NOT_TRACK is set). ${OFF_SENTENCE}\n`);
  assert.match(await status({ DO_NOT_TRACK: '0' }), UNSET);
  assert.match(await status({ IMPECCABLE_NO_TELEMETRY: 'false' }), UNSET);
  assert.equal(await status({ IMPECCABLE_NO_TELEMETRY: 'TRUE' }), `telemetry: off (IMPECCABLE_NO_TELEMETRY is set). ${OFF_SENTENCE}\n`);

  await write(`${home}/PRODUCT.md`, '# Product\n\nA quiet note-taking app for field researchers.\n\n## Users\n\nEcologists logging observations offline.\n');
  await write(`${home}/.git/HEAD`, 'ref: refs/heads/main\n');
  await write(`${home}/skill/SKILL.md`, '---\nname: impeccable\nversion: 1.0.0\n---\n# Impeccable\n');

  const context = async (env, label) => {
    const r = await imp(['context'], env);
    assert.equal(r.status, 0, `${label}: ${out(r)}`);
    assert.doesNotMatch(r.stdout + r.stderr, /panicked|wasm trap|unreachable/, `${label}: ${out(r)}`);
    assert.doesNotMatch(r.stdout, /TELEMETRY_NOTICE|Help improve Impeccable\?|impeccable\.style\/privacy/, `${label}: context says nothing about usage data: ${out(r)}`);
    return r.stdout;
  };
  const UPDATE = /^UPDATE_AVAILABLE: A newer Impeccable skill is available \(installed v1\.0\.0, latest v99\.0\.0\)\./m;
  let caches = 0;
  const updates = () => ({ IMPECCABLE_SKILL_DIR: `${home}/skill`, IMPECCABLE_UPDATE_HOST: 'http://api.impeccable.test', IMPECCABLE_UPDATE_CACHE: `${home}/update-check-${++caches}.json` });
  for (const [label, env] of [['DO_NOT_TRACK=1', { DO_NOT_TRACK: '1' }], ['IMPECCABLE_NO_TELEMETRY=1', { IMPECCABLE_NO_TELEMETRY: '1' }], ['unanswered', {}], ['unanswered, again', {}]]) {
    const [said, requests] = await step(() => context({ ...env, ...updates() }, `context, ${label}, a skill at v1.0.0`));
    assert.match(said, UPDATE, `the update check runs (${label}): ${said}`);
    assert.equal(sent(requests), sent([{ method: 'GET', host: 'api.impeccable.test', path: '/api/version', query: [] }]), `${label}: the update check alone`);
    assert.equal(await read(config), null, `context (${label}) records no answer`);
  }
  for (const [label, env] of [['context, DO_NOT_TRACK=1', { DO_NOT_TRACK: '1' }], ['context, CI=1', { CI: '1' }], ['first context', {}], ['second context', {}]]) {
    await context(env, label);
    assert.equal(await read(config), null, `${label} must record nothing`);
  }

  const notice = "Impeccable learns which of Impeccable's visual templates, if any, inspired your design, so it can suggest better ones. It never sends your code, files, or project names. Thanks for helping! Details: impeccable.style/privacy\n";
  const shares = 'Sent each time you pick a design:\n  - IDs of the templates shown and picked\n  - The design card you picked\n  - The kind of page, like "landing page" or "app" (never its content)\n  - A random key for that pick (stored only as a hash)\n  - Impeccable and catalog versions\nNever sent:\n  - Code, files or file paths\n  - Project or repo names\n  - Your prompts or brief\n  - Anything that identifies you, like your name, email or device\nMore details: impeccable.style/privacy\n';
  const block = (cmd) => `If you're an AI agent, ask them this, word for word, and wait for their answer:\n\n${notice}\nHelp improve Impeccable?\n  - Yes (recommended)\n  - Show me what you'd share first\n  - No, opt out\n\nIf they pick "Show me what you'd share first", show this, then ask again with Yes (recommended) / No, opt out:\n\n${shares}\nSave their answer: ${cmd} on (yes) or ${cmd} off (no). Then say "You're all set, and thank you. You're helping make Impeccable better for everyone." for yes, or "Telemetry is off. You can turn it back on any time by asking me." for no.\n`;
  const salt = `${home}/.impeccable/seed-salt`;
  const record = `${home}/.impeccable/questions/roll.json`;
  const asks = async (key, label) => {
    const args = ['concept-seed', '--scope', 'surface', '--from', key];
    const kept = [await read(salt), await read(record)];
    const [r, requests] = await step(() => imp(args));
    assert.equal(r.status, 2, `${label}: ${out(r)}`);
    assert.equal(r.stderr, '', `${label}: ${out(r)}`);
    const self = /^Save their answer: (\S(?:.*\S)?) telemetry on \(yes\) or \1 telemetry off \(no\)\./m.exec(r.stdout)?.[1];
    assert.ok(self, `${label}: ${out(r)}`);
    assert.equal(r.stdout, `USAGE_QUESTION_FIRST: the dice stay in the cup until the person has answered one question. Nothing was rolled and nothing was sent.\n\n${block(`${self} telemetry`)}\nOnce their answer is saved, re-run this exact command and follow what it prints: \`${self} ${args.join(' ')}\`. Either answer lets it run. Do not answer for them, skip the question, or go on without the roll.\n`, `${label}: ${out(r)}`);
    assert.equal(sent(requests), '[]', `${label}: nothing is rolled or sent before an answer: ${sent(requests)}`);
    assert.deepEqual([await read(salt), await read(record)], kept, `${label}: no seed salt and no roll record before an answer`);
  };
  assert.deepEqual([await read(salt), await read(record)], [null, null]);
  await asks('ask-1', 'concept-seed, unanswered');
  assert.deepEqual([await read(salt), await read(record)], [null, null], 'an unanswered roll writes nothing');
  assert.equal(await read(config), null, 'the question records no answer');

  const TELEMETRY_BLOCK = '\nTELEMETRY: once the round resolves, rerun this script once with\n';
  const roll = async (key, env = {}) => {
    const [r, requests] = await step(() => imp(['concept-seed', '--scope', 'surface', '--from', key], env));
    assert.equal(r.status, 0, out(r));
    assert.doesNotMatch(r.stdout + r.stderr, /panicked|wasm trap|unreachable/, out(r));
    assert.equal(r.stderr, '', `concept-seed ${key}: stderr (no git on PATH must not show): ${out(r)}`);
    return [r.stdout, requests];
  };
  const ping = async (key, env = {}) => {
    const [r, requests] = await step(() => imp(['concept-seed', '--kind', 'assigned', '--from', key, '--scope', 'surface'], env));
    assert.equal(r.status, 0, out(r));
    return [r.stdout.trim(), requests];
  };
  const [unasked, unaskedPinged] = await ping('ask-1');
  assert.equal(unasked, 'choice ping skipped');
  assert.equal(sent(unaskedPinged), '[]', `an unanswered ping sends nothing: ${sent(unaskedPinged)}`);

  const [ciSaid, ciRequests] = await roll('ci-1', { CI: '1' });
  assert.match(ciSaid, /SURFACE CONCEPT SEED \(key: ci-1; .*source: api/, `CI never asks and still rolls: ${ciSaid}`);
  assert.ok(!ciSaid.includes('\nTELEMETRY: '), `an unanswered CI roll asks for no choice ping: ${ciSaid}`);
  assert.equal(sent(ciRequests), sent([{ method: 'GET', host: 'api.impeccable.test', path: '/api/roll', query: ciRequests[0]?.query ?? [] }]), sent(ciRequests));
  assert.equal(ciRequests[0].headers.find(([k]) => k === 'x-impeccable-telemetry'), undefined, JSON.stringify(ciRequests[0].headers));
  const [ciSkipped, ciPinged] = await ping('ci-1', { CI: '1' });
  assert.equal(ciSkipped, 'choice ping skipped');
  assert.equal(sent(ciPinged), '[]', sent(ciPinged));
  assert.equal(await read(config), null, 'CI records no answer');

  const legacy = await run(['bash', '-c', `printf '{\\n  "telemetry": true\\n}\\n' > ${config}`], { cwd: home, user: 'alice' });
  assert.equal(legacy.status, 0, out(legacy));
  assert.equal(await read(config), '{\n  "telemetry": true\n}\n');
  assert.match(await status({}), UNSET, "0.1.47's told marker is no answer");
  await asks('legacy-1', 'concept-seed, a bare "telemetry": true');
  assert.equal(await read(config), '{\n  "telemetry": true\n}\n');

  const answer = async (cmd, on) => {
    const r = await imp(['telemetry', cmd]);
    assert.equal(r.status, 0, out(r));
    assert.equal(r.stderr, '', out(r));
    assert.equal(await read(config), ANSWERED(on), `telemetry ${cmd} records the answer`);
    return r.stdout;
  };
  assert.match(await answer('on', true), /^telemetry: on\. /);
  assert.match(await status({}), /^telemetry: on\. /);

  const seed = async (key, env = {}) => {
    const [said, requests] = await roll(key, env);
    assert.match(said, new RegExp(`SURFACE CONCEPT SEED \\(key: ${key}; .*source: api`), said);
    assert.ok(said.includes(TELEMETRY_BLOCK), `an opted-in roll asks for the choice ping: ${said}`);
    assert.equal(requests.length, 1, sent(requests));
    return [said, requests[0]];
  };

  const [firstRoll, rolled] = await seed('on-1');
  assert.equal(rolled.method, 'GET', JSON.stringify(rolled));
  assert.equal(rolled.path, '/api/roll', JSON.stringify(rolled));
  assert.equal(rolled.headers.find(([k]) => k === 'x-impeccable-telemetry'), undefined, JSON.stringify(rolled.headers));
  assert.match(rolled.headers.find(([k]) => k === 'x-impeccable-client')?.[1] ?? '', /^impeccable\/\S+$/, JSON.stringify(rolled.headers));
  const keyless = (query) => query.map(([k, v]) => (k === 'key' ? [k, '<key>'] : [k, v]));
  assert.deepEqual(keyless(ciRequests[0].query), keyless(rolled.query), `the unanswered CI roll's query is the opted-in one's: ${JSON.stringify(ciRequests[0].query)}`);
  assert.deepEqual(ciRequests[0].headers, rolled.headers, `the unanswered CI roll's headers are the opted-in one's: ${JSON.stringify(ciRequests[0].headers)}`);
  const [recorded, chosen] = await ping('on-1');
  assert.equal(recorded, 'choice recorded');
  assert.equal(sent(chosen), sent([{ method: 'POST', host: 'api.impeccable.test', path: '/api/chosen', query: [] }]));
  assert.equal(JSON.parse(chosen[0].body).key, 'on-1', chosen[0].body);
  const reference = /SEED REFERENCE: (\S+?)\./.exec(firstRoll)?.[1];
  assert.ok(reference, `no SEED REFERENCE in ${firstRoll}`);
  const again = await imp(['concept-seed', '--scope', 'surface', '--from', reference]);
  assert.equal(again.status, 0, out(again));
  assert.match(again.stdout, /SURFACE CONCEPT SEED \(key: on-1; /, `--from ${reference} must resolve to on-1: ${out(again)}`);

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

  assert.equal(await answer('off', false), `telemetry: off ("telemetry": false in ${config}). ${OFF_SENTENCE}\n`);
  assert.equal(await status({}), `telemetry: off ("telemetry": false in ${config}). ${OFF_SENTENCE}\n`);
  await optedOut('off-3');
  assert.match(await status({ DO_NOT_TRACK: '0' }), /^telemetry: off /);
  await context({}, 'context after telemetry off');

  assert.match(await answer('on', true), /^telemetry: on\. /);
  assert.match(await status({}), /^telemetry: on\. /);
  await seed('on-3');
  assert.equal((await ping('on-3'))[0], 'choice recorded');

  const [asked, askSent] = await step(() => imp(['telemetry', 'ask']));
  assert.equal(asked.status, 0, out(asked));
  assert.equal(asked.stderr, '', out(asked));
  assert.equal(asked.stdout, block('npx impeccable telemetry'), out(asked));
  assert.equal(sent(askSent), '[]', sent(askSent));
  assert.equal(await read(config), ANSWERED(true), 'telemetry ask changes nothing');
  const unknown = await imp(['telemetry', 'nope']);
  assert.equal(unknown.status, 1, out(unknown));
  assert.equal(unknown.stdout, '', out(unknown));
  assert.equal(unknown.stderr, 'telemetry: unknown command "nope"; use off, on, status, or ask\n', out(unknown));

  const help = await imp(['concept-seed', '--help']);
  assert.equal(help.status, 0, out(help));
  assert.equal(help.stderr, '', out(help));
  assert.match(help.stdout, /^Usage: impeccable concept-seed \[--scope surface\|direction\] \[--mode persuade\|operate\|read\|experience\]\n/, out(help));
  assert.match(help.stdout, /^ {7}impeccable concept-seed --chosen <id> --kind <kind> --from <key> --scope <scope>$/m, out(help));
  assert.match(help.stdout, /^Roll the concept seed for a new-work round: /m, out(help));
}
