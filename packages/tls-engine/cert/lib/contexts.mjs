import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { probe } from './probe.mjs';
import { makeCa } from './x509.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../../..');
const HOST = 'probe.test';
const REFUSED = ['PSA - Insufficient entropy', 'PSA - Insufficient entropy'];
const CONTEXTS = ['window', 'worker', 'service worker'];

const RUN = `import createTlsEngine from '/slicc-tls-engine.mjs';
import { probe } from '/probe.mjs';
export const run = async () => {
  const given = await (await fetch('/given.json')).json();
  return probe(() => createTlsEngine(), { host: given.host, ca: Uint8Array.from(given.ca), chain: Uint8Array.from(given.chain), key: Uint8Array.from(given.key) });
};
`;
const PAGE = `<!doctype html><meta charset="utf-8"><title>tls-engine</title>
<script type="module">
import { run } from '/run.mjs';
const answer = (target) => new Promise((done, failed) => {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = ({ data }) => (data.error ? failed(new Error(data.error)) : done(data.ok));
  target.postMessage(null, [port2]);
});
window.contexts = {
  window: run,
  worker: () => answer(new Worker('/worker.mjs', { type: 'module' })),
  'service worker': async () => {
    await navigator.serviceWorker.register('/worker.mjs', { type: 'module' });
    return answer((await navigator.serviceWorker.ready).active);
  },
};
</script>
`;
const WORKER = `import { run } from '/run.mjs';
self.addEventListener('message', (event) => {
  const [port] = event.ports;
  const done = run().then((ok) => port.postMessage({ ok }), (err) => port.postMessage({ error: String(err.stack ?? err) }));
  event.waitUntil?.(done);
});
`;

let work;
let dist;
let given;
let server;
let browser;
let page;

function check(r, where) {
  assert.deepEqual(r.runs.map(({ verify, said }) => [verify, said]), Array(3).fill([0, 'pingpong']), `${where}: three sessions verify the server and carry data`);
  assert.equal(new Set(r.runs.map(({ random }) => random)).size, 3, `${where}: each session has its own random numbers`);
  const [a, b] = r.counted;
  assert.ok(a.calls > 0, `${where}: the engine asks crypto.getRandomValues`);
  assert.deepEqual(a, b, `${where}: the engine has no other source: the same bytes from crypto.getRandomValues give the same session`);
  assert.deepEqual(r.failing, REFUSED, `${where}: no key and no session when crypto.getRandomValues throws`);
  assert.deepEqual(r.missing, REFUSED, `${where}: no key and no session without crypto`);
  assert.equal(r.after, 'pingpong', `${where}: a new engine works again`);
}

before(async () => {
  work = mkdtempSync(join(tmpdir(), 'tls-engine-contexts-'));
  const tgz = resolve(process.env.TLS_ENGINE_TGZ || '.homescoop-out/package.tgz');
  const r = spawnSync('tar', ['-xzf', tgz, '-C', work], { encoding: 'utf8' });
  assert.equal(r.status, 0, `tar -xzf ${tgz}: ${r.stderr}`);
  dist = join(work, 'package/dist');
  const ca = makeCa();
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  given = { host: HOST, ca: ca.der, chain: ca.issue(HOST, publicKey.export({ type: 'spki', format: 'der' })), key: privateKey.export({ type: 'pkcs8', format: 'der' }) };
});
after(async () => {
  await browser?.close();
  server?.close();
  rmSync(work, { recursive: true, force: true });
});

test('in Node, which the certs beside this one use', async () => {
  const { default: createTlsEngine } = await import(join(dist, 'slicc-tls-engine.mjs'));
  const wasmBinary = readFileSync(join(dist, 'slicc-tls-engine.wasm'));
  check(await probe(() => createTlsEngine({ wasmBinary }), given), 'Node');
});

test('in Chromium: a window, a worker and a service worker', { skip: process.env.TLS_ENGINE_NO_BROWSER === '1' }, async (t) => {
  let modules = process.env.HOMESCOOP_CERT_NODE_MODULES;
  if (!modules) {
    const prefix = join(work, 'nm');
    const h = spawnSync('bash', ['scripts/cert-review/harness.sh', 'tls-engine', prefix], { cwd: root, encoding: 'utf8' });
    assert.equal(h.status, 0, `scripts/cert-review/harness.sh tls-engine: ${h.stdout}${h.stderr}`);
    modules = join(prefix, 'node_modules');
  }
  const { chromium } = createRequire(join(modules, 'x.js'))('playwright-core');
  const files = {
    '/': ['text/html', PAGE],
    '/run.mjs': ['text/javascript', RUN],
    '/worker.mjs': ['text/javascript', WORKER],
    '/probe.mjs': ['text/javascript', readFileSync(join(here, 'probe.mjs'))],
    '/given.json': ['application/json', JSON.stringify({ ...given, ca: [...given.ca], chain: [...given.chain], key: [...given.key] })],
  };
  for (const f of readdirSync(dist).filter((f) => f.startsWith('slicc-tls-engine.'))) files[`/${f}`] = [f.endsWith('.wasm') ? 'application/wasm' : 'text/javascript', readFileSync(join(dist, f))];
  server = createServer((req, res) => {
    const [type, body] = files[req.url] ?? [];
    res.writeHead(type ? 200 : 404, { 'content-type': type ?? 'text/plain' }).end(body);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  browser = await chromium.launch();
  page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(() => window.contexts);
  for (const where of CONTEXTS) await t.test(where, async () => check(await page.evaluate((w) => window.contexts[w](), where), where));
});
