import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import { createServer } from 'node:https';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { makeCa, pem, selfSigned } from '../../tls-engine/cert/lib/x509.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const meta = JSON.parse(readFileSync(join(here, '../cert/meta.json'), 'utf8'));
const arg = (n) => {
  const i = process.argv.indexOf(n);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const tarball = arg('--tarball');
assert.ok(tarball, 'usage: tls.mjs --tarball <package.tgz> [--kernel <spec>]');
const DAY = 86400_000;
const ADDR = '93.184.216.34';
const HOST = 'site.test';
const BIG = randomBytes(1 << 20);
const EC = { type: 'ec', namedCurve: 'P-256' };
const EC384 = { type: 'ec', namedCurve: 'P-384' };
const RSA = { type: 'rsa', modulusLength: 2048 };

function leaf(ca, host, keyOptions, issue = {}, chain = '') {
  const { type, ...options } = keyOptions;
  const { privateKey, publicKey } = generateKeyPairSync(type, options);
  const der = ca.issue(host, publicKey.export({ type: 'spki', format: 'der' }), issue);
  return { cert: pem(der) + chain, key: privateKey.export({ type: 'pkcs8', format: 'pem' }), privateKey };
}

const root = makeCa('homescoop curl cert root', { pathLen: 1 });
const middle = makeCa('homescoop curl cert intermediate', { parent: root });
const rsaRoot = makeCa('homescoop curl cert RSA root', { keyOptions: RSA });
const stranger = makeCa('homescoop curl cert stranger');
const own = selfSigned(HOST);
const now = Date.now();
const TLS12 = { minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2' };
const TLS13 = { minVersion: 'TLSv1.3', maxVersion: 'TLSv1.3' };
const mutual = { ca: root.pem, requestCert: true, rejectUnauthorized: true };

const accepted = {
  'P-256, TLS 1.3': { tls: { ...leaf(root, HOST, EC), ...TLS13 } },
  'P-256, TLS 1.2': { tls: { ...leaf(root, HOST, EC), ...TLS12 } },
  'P-384 behind an intermediate, TLS 1.3': { tls: { ...leaf(middle, HOST, EC384, {}, middle.pem), ...TLS13 } },
  'P-384 behind an intermediate, TLS 1.2': { tls: { ...leaf(middle, HOST, EC384, {}, middle.pem), ...TLS12 } },
  'RSA, TLS 1.3 (RSA-PSS)': { tls: { ...leaf(rsaRoot, HOST, RSA), ...TLS13 } },
  'RSA, TLS 1.2, RSA-PSS key exchange signature': { tls: { ...leaf(rsaRoot, HOST, RSA), ...TLS12, sigalgs: 'rsa_pss_rsae_sha256' } },
  'RSA, TLS 1.2, PKCS #1 key exchange signature': { tls: { ...leaf(rsaRoot, HOST, RSA), ...TLS12, sigalgs: 'RSA+SHA256' } },
  'a wildcard name': { host: 'www.site.test', tls: leaf(root, '*.site.test', EC) },
  'an IP address in the certificate': { host: ADDR, tls: leaf(root, ADDR, EC) },
};
const refused = {
  'another host name': leaf(root, 'other.test', EC),
  'a wildcard for a deeper name': { host: 'a.b.site.test', ...leaf(root, '*.site.test', EC) },
  'an IP address the certificate does not have': { host: ADDR, ...leaf(root, '93.184.216.35', EC) },
  'an expired certificate': leaf(root, HOST, EC, { notBefore: new Date(now - 9 * DAY), notAfter: new Date(now - DAY) }),
  'a certificate from the future': leaf(root, HOST, EC, { notBefore: new Date(now + DAY), notAfter: new Date(now + 9 * DAY) }),
  'a CA that is not trusted': leaf(stranger, HOST, EC),
  'a self-signed certificate': { cert: own.pem, key: own.key.export({ type: 'pkcs8', format: 'pem' }) },
  'a missing intermediate': leaf(middle, HOST, EC),
};
const clientOnly = leaf(root, HOST, EC, { eku: '1.3.6.1.5.5.7.3.2' });

const servers = [];
const ports = new Map();
async function listen(tls) {
  const server = createServer(tls, (req, res) => {
    if (req.url === '/big') return res.end(BIG);
    const s = req.socket;
    res.end(`${s.getProtocol()} ${s.isSessionReused() ? 'resumed' : 'full'} ${s.getPeerCertificate()?.subject?.CN ?? 'anonymous'}\n`);
  });
  server.on('tlsClientError', () => {});
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  servers.push(server);
  const port = 4000 + ports.size;
  ports.set(port, server.address().port);
  return port;
}

const uplink = {
  traits: { tcp: true, udp: false, ipv6: false },
  routes: { prefixes: [], exit: true },
  resolve: async (name) => (name === HOST || name.endsWith(`.${HOST}`) ? [ADDR] : []),
  dial: ({ host, port }) => new Promise((ok, fail) => {
    const to = host === ADDR ? ports.get(port) : undefined;
    if (!to) return fail(Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }));
    const s = connect(to, '127.0.0.1');
    const chunks = [];
    const waiters = [];
    let ended = false;
    const push = (v) => (waiters.length ? waiters.shift()(v) : chunks.push(v));
    const end = () => {
      if (ended) return;
      ended = true;
      while (waiters.length) waiters.shift()(null);
    };
    s.on('data', (d) => push(new Uint8Array(d)));
    s.on('end', end);
    s.on('error', (e) => {
      end();
      fail(e);
    });
    s.once('connect', () => ok({
      localAddr: { host: '100.100.100.100', port: s.localPort },
      remoteAddr: { host, port },
      read: () => (chunks.length ? Promise.resolve(chunks.shift()) : ended ? Promise.resolve(null) : new Promise((r) => waiters.push(r))),
      write: (bytes) => new Promise((r) => s.write(Buffer.from(bytes), () => r(bytes.length))),
      closeWrite: async () => {
        s.end();
      },
      close: async () => {
        s.destroy();
      },
    }));
  }),
};

const work = mkdtempSync(join(tmpdir(), 'curl-tls-'));
const sh = (cmd, argv) => execFileSync(cmd, argv, { stdio: ['ignore', 'pipe', 'inherit'] }).toString();
let k;
const failed = [];
let rows = 0;
async function row(name, check) {
  rows += 1;
  try {
    await check();
    console.log(`ok ${name}`);
  } catch (err) {
    failed.push(name);
    console.log(`not ok ${name}: ${err.message}`);
  }
}

try {
  const pkg = join(work, 'pkg');
  mkdirSync(pkg);
  sh('tar', ['xzf', resolve(tarball), '-C', pkg]);
  let kroot = arg('--kernel-dir');
  if (!kroot) {
    sh('npm', ['install', '--prefix', join(work, 'nm'), '--no-fund', '--no-audit', '--silent', arg('--kernel') ?? meta.kernel]);
    kroot = join(work, 'nm/node_modules/@ai-ecoverse/slicc-kernel');
  }
  const kver = JSON.parse(readFileSync(join(kroot, 'package.json'), 'utf8')).version;
  const { createNodeKernel } = await import(pathToFileURL(join(resolve(kroot), 'dist/node.js')).href);
  k = await createNodeKernel({ users: 'enforce', network: { uplink } });
  await k.setRoutes({ prefixes: [], exit: true });
  const { name } = JSON.parse(readFileSync(join(pkg, 'package/package.json'), 'utf8'));
  const copy = async (src, dest) => {
    for (const e of readdirSync(src)) {
      const p = join(src, e);
      if (statSync(p).isDirectory()) await copy(p, `${dest}/${e}`);
      else await k.writeFile(`${dest}/${e}`, readFileSync(p));
    }
  };
  await copy(join(pkg, 'package/bin'), `/node_modules/${name}/bin`);
  await k.writeFile(`/node_modules/${name}/package.json`, readFileSync(join(pkg, 'package/package.json')));
  const client = leaf(root, 'alice', EC, { eku: '1.3.6.1.5.5.7.3.2' });
  const put = (file, text) => k.writeFile(`/tmp/tls/${file}`, Buffer.from(text));
  await put('trust.pem', root.pem + rsaRoot.pem);
  await put('client.pem', client.cert);
  await put('client.key', client.key);
  await put('client-locked.key', client.privateKey.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'open' }));
  const curl = (...args) => Promise.race([
    k.run(['curl', '-sS', '--noproxy', '*', '--cacert', 'trust.pem', ...args], { cwd: '/tmp/tls', env: {} }),
    new Promise((r) => {
      setTimeout(() => r({ status: 'no exit within 60 s', stdout: '', stderr: '' }), 60000).unref();
    }),
  ]);
  for (let i = 0; ; i += 1) {
    const r = await curl('--version').catch((err) => ({ status: String(err), stdout: '', stderr: '' }));
    if (r.status === 0) {
      console.log(`== slicc-kernel ${kver} (Node entry): ${r.stdout.split('\n')[0]}`);
      break;
    }
    if (i >= 100) assert.fail(`curl --version: ${r.status} ${r.stdout}${r.stderr}`);
    await new Promise((ok) => setTimeout(ok, 200));
  }

  for (const [what, { host = HOST, tls }] of Object.entries(accepted)) {
    const port = await listen(tls);
    await row(`accepted: ${what}`, async () => {
      const r = await curl(`https://${host}:${port}/`);
      assert.equal(r.status, 0, `rc=${r.status} ${r.stderr}`);
      assert.match(r.stdout, new RegExp(`^${tls.minVersion ?? 'TLSv1.3'} full anonymous\\n$`));
      await curl('-o', 'big', `https://${host}:${port}/big`);
      const got = await k.readFile('/tmp/tls/big');
      assert.equal(createHash('sha256').update(got).digest('hex'), createHash('sha256').update(BIG).digest('hex'), 'a 1 MiB body arrives whole');
    });
  }
  for (const [what, { host = HOST, ...tls }] of Object.entries(refused)) {
    const port = await listen(tls);
    await row(`refused: ${what}`, async () => {
      const r = await curl(`https://${host}:${port}/`);
      assert.equal(r.status, 60, `rc=${r.status} ${r.stdout}${r.stderr}`);
      assert.equal(r.stdout, '');
      const insecure = await curl('-k', `https://${host}:${port}/`);
      assert.equal(insecure.status, 0, `-k: rc=${insecure.status} ${insecure.stderr}`);
    });
  }

  const clientOnlyPort = await listen(clientOnly);
  await row('refused, also with -k: a client certificate used by a server', async () => {
    for (const more of [[], ['-k']]) {
      const r = await curl(...more, `https://${HOST}:${clientOnlyPort}/`);
      assert.equal(r.status, 35, `${more}: rc=${r.status} ${r.stdout}${r.stderr}`);
    }
  });

  for (const [version, limits] of [['TLSv1.2', TLS12], ['TLSv1.3', TLS13]]) {
    const port = await listen({ ...leaf(root, HOST, EC), ...mutual, ...limits });
    const at = `https://${HOST}:${port}/`;
    await row(`client certificate, ${version}`, async () => {
      const r = await curl('--cert', 'client.pem', '--key', 'client.key', at);
      assert.equal(r.stdout, `${version} full alice\n`, `rc=${r.status} ${r.stderr}`);
      const locked = await curl('--cert', 'client.pem', '--key', 'client-locked.key', '--pass', 'open', at);
      assert.equal(locked.stdout, `${version} full alice\n`, `encrypted key: rc=${locked.status} ${locked.stderr}`);
      const wrong = await curl('--cert', 'client.pem', '--key', 'client-locked.key', '--pass', 'shut', at);
      assert.equal(wrong.status, 58, `wrong passphrase: rc=${wrong.status} ${wrong.stderr}`);
      const none = await curl(at);
      assert.notEqual(none.status, 0, 'no client certificate');
      assert.equal(none.stdout, '');
    });
    const plain = await listen({ ...leaf(root, HOST, EC), ...limits });
    await row(`a second connection, ${version}`, async () => {
      const url = `https://${HOST}:${plain}/`;
      const r = await curl('-H', 'Connection: close', '-w', '%{num_connects}\n', url, url);
      assert.match(r.stdout, new RegExp(`^${version} full anonymous\\n1\\n${version} (?:full|resumed) anonymous\\n1\\n$`), `rc=${r.status} ${r.stderr}`);
      console.log(`  ${r.stdout.trim().split('\n').join(', ')}`);
    });
    await row(`--tls-max and --tlsv1.3 against ${version} only`, async () => {
      const url = `https://${HOST}:${plain}/`;
      const max = await curl('--tls-max', '1.2', url);
      const min = await curl('--tlsv1.3', url);
      const [works, fails] = version === 'TLSv1.2' ? [max, min] : [min, max];
      assert.equal(works.status, 0, `rc=${works.status} ${works.stderr}`);
      assert.equal(fails.status, 35, `rc=${fails.status} ${fails.stdout}${fails.stderr}`);
    });
  }
  assert.deepEqual(failed, [], `curl-tls: ${failed.length} of ${rows} rows failed`);
  console.log(`curl-tls: PASS ${rows} rows`);
} finally {
  for (const s of servers) {
    s.closeAllConnections();
    s.close();
  }
  await k?.terminate?.();
  rmSync(work, { recursive: true, force: true });
}
