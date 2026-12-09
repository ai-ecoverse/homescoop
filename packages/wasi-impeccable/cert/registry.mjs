const responder = {
  toString: () => `(req) => {
    const state = (globalThis.__impregistry ||= { asked: {} });
    const u = new URL(req.url);
    const json = (status, body) => ({ status, headers: [['content-type', 'application/json']], body: JSON.stringify(body) });
    const m = /^\\/-\\/package\\/([^/]+)\\/dist-tags$/.exec(u.pathname);
    if (u.host !== 'registry.npmjs.org' || req.method !== 'GET' || !m) return { status: 404, body: 'not mocked' };
    const name = decodeURIComponent(m[1]);
    const asked = (state.asked[name] = (state.asked[name] ?? 0) + 1);
    if (asked > 1) return json(200, { latest: name === 'react' ? '16.14.0' : '1.0.0' });
    if (name === 'left-pad') return json(200, { latest: '1.3.0' });
    if (name === 'react') return json(200, { latest: '19.2.0' });
    return json(404, { error: 'Not found' });
  }`,
};

export default async function ({ run, write, read, assert, serve }) {
  await serve(responder);
  const H = '/home/impregistry';
  const site = `${H}/site`;
  const SITE_IDS = ['https-enforced', 'certificate-renews', 'security-headers', 'email-authentication', 'security-txt'];
  await write(`${site.slice(1)}/.git/HEAD`, 'ref: refs/heads/main\n');
  await write(
    `${site.slice(1)}/package.json`,
    `${JSON.stringify({
      name: 'site',
      private: true,
      homepage: 'https://shop.impeccable-cert.dev/',
      dependencies: { 'left-pad': '^1.3.0', react: '^16.14.0', 'lefpad-typo': '1.0.0' },
      devDependencies: { '@acme/ui': '2.0.0' },
    })}\n`,
  );
  await write(`${site.slice(1)}/index.html`, '<!doctype html><html lang="en"><head><title>Shop</title><link rel="canonical" href="https://shop.impeccable-cert.dev/"></head><body><h1>Shop</h1></body></html>\n');
  const show = (label, r) => `${label} → rc=${r.status}\n--- stdout\n${r.stdout.slice(0, 2000)}\n--- stderr\n${r.stderr.slice(0, 800)}`;
  const imp = (args, cwd = site) => run(['impeccable', ...args], { cwd, env: { HOME: H, IMPECCABLE_NO_UPDATE_CHECK: '1', IMPECCABLE_NO_TELEMETRY: '1' } });
  const clean = (label, r) => assert.ok(!/Unknown command|panicked|wasm trap|unreachable/.test(r.stderr), show(label, r));
  const roadmap = async (label) => {
    const r = await imp(['foundations', '--json']);
    clean(label, r);
    assert.equal(r.status, 0, show(label, r));
    const body = JSON.parse(r.stdout);
    assert.equal(body.items['real-packages'], 'failing', show(label, r));
    assert.equal(body.items['current-dependencies'], 'failing', show(label, r));
    for (const id of SITE_IDS) assert.ok(!(id in body.items), `${id} settled on WASI\n${show(label, r)}`);
    for (const [id, state] of Object.entries(body.items)) {
      assert.ok(['checked', 'failing'].includes(state), `${id}: ${state}\n${show(label, r)}`);
    }
    return body;
  };

  const first = await roadmap('foundations --json');
  const cache = JSON.parse(await read(`${H}/.impeccable/foundations-registry.json`));
  assert.deepEqual(Object.keys(cache).sort(), ['@acme/ui', 'lefpad-typo', 'left-pad', 'react'], JSON.stringify(cache));
  assert.equal(cache['left-pad'].latest, '1.3.0', JSON.stringify(cache));
  assert.equal(cache.react.latest, '19.2.0', JSON.stringify(cache));
  assert.equal(cache['lefpad-typo'].missing, true, JSON.stringify(cache));
  assert.equal(cache['@acme/ui'].missing, true, JSON.stringify(cache));
  for (const entry of Object.values(cache)) assert.ok(Number.isInteger(entry.at) && entry.at > 1_700_000_000, JSON.stringify(cache));

  const again = await roadmap('foundations --json again (the kept answers)');
  assert.deepEqual(again, first);

  const text = await imp(['foundations', 'site'], H);
  clean('foundations site', text);
  assert.equal(text.status, 0, show('foundations site', text));
  assert.match(text.stdout, /^✗ Only real packages {2}\(real-packages\)$/m, show('foundations site', text));
  assert.match(text.stdout, /^✗ Current dependencies {2}\(current-dependencies\)$/m, show('foundations site', text));
  for (const title of ['HTTPS only', 'Certificate renewing', 'Security headers', "Email can't be spoofed", 'A security contact']) {
    assert.ok(text.stdout.includes(`\n· ${title}  (not checked)\n`), `${title}\n${show('foundations site', text)}`);
  }

  const sub = await imp(['foundations', '--json'], H);
  clean('foundations above the work tree', sub);
  assert.equal(sub.status, 0, show('foundations above the work tree', sub));
  const above = JSON.parse(sub.stdout);
  assert.ok(!('real-packages' in above.items) && !('current-dependencies' in above.items), show('foundations above the work tree', sub));

  const ls = await run(['ls', '-A', `${H}/.impeccable`], { cwd: H });
  assert.equal(ls.status, 0, show('ls ~/.impeccable', ls));
  assert.deepEqual(ls.stdout.split('\n').filter(Boolean), ['foundations-registry.json'], show('ls ~/.impeccable', ls));
}
