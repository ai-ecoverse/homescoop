import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { X509Certificate, createCipheriv, createDecipheriv, createECDH, createHash, createHmac, createPublicKey, diffieHellman, generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, connect as tcp } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const CHAINS = join(dirname(fileURLToPath(import.meta.url)), '..', 'chains');
const RECORDED = JSON.parse(readFileSync(join(CHAINS, 'chains.json'), 'utf8'));
const AT = Date.parse(RECORDED.verifyAt);
const DAY = 86400_000;
const SCRATCH = 64 * 1024;
const VERIFY_FAILED = -0x2700;
const UNEXPECTED_MESSAGE = -0x7700;
const UNVERIFIED = 0xffffffff;
const BADCERT = { EXPIRED: 0x01, CN_MISMATCH: 0x04, NOT_TRUSTED: 0x08, FUTURE: 0x0200 };
const ALERT = { unexpected_message: 10, bad_certificate: 42, unknown_ca: 48 };

let work;
function packageDir() {
  if (process.env.TLS_ENGINE_PACKAGE) return resolve(process.env.TLS_ENGINE_PACKAGE);
  const tgz = resolve(process.env.TLS_ENGINE_TGZ || '.homescoop-out/package.tgz');
  work = mkdtempSync(join(tmpdir(), 'tls-engine-chains-'));
  const r = spawnSync('tar', ['-xzf', tgz, '-C', work], { encoding: 'utf8' });
  assert.equal(r.status, 0, `tar -xzf ${tgz}: ${r.stderr}`);
  return join(work, 'package');
}

const sha256hex = (der) => createHash('sha256').update(der).digest('hex');
const keyName = (cert) => {
  const { asymmetricKeyType: type, asymmetricKeyDetails: d } = cert.publicKey;
  return type === 'rsa' ? `rsa-${d.modulusLength}` : `ecdsa-${{ prime256v1: 'p256', secp384r1: 'p384', secp521r1: 'p521' }[d.namedCurve]}`;
};
const commonName = (cert) => cert.subject.match(/^CN=(.*)$/m)[1];

function splitBundle(bundle) {
  const ders = [];
  for (let at = 0; at < bundle.length; ) {
    const len = bundle[at + 1] & 0x80 ? bundle.readUIntBE(at + 2, bundle[at + 1] & 0x7f) + 2 + (bundle[at + 1] & 0x7f) : bundle[at + 1] + 2;
    ders.push(bundle.subarray(at, at + len));
    at += len;
  }
  return ders;
}

const readCerts = (file) => readFileSync(join(CHAINS, file), 'utf8').match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g).map((p) => new X509Certificate(p));
const readChain = (c) => {
  const certs = readCerts(c.file);
  return { ...c, certs, ders: certs.map((x) => x.raw) };
};
const chains = RECORDED.chains.map(readChain);
const removed = RECORDED.removed.chains.map(readChain);
const removedRoots = readCerts(RECORDED.removed.roots);
const label = (c) => `${commonName(c)} (${keyName(c)})`;

function walkServed(chain, trusted) {
  const walked = [chain.certs[0]];
  for (let c = chain.certs[0]; !(c.issuer === trusted.subject && c.verify(trusted.publicKey)); ) {
    c = chain.certs.find((x) => !walked.includes(x) && x.subject === c.issuer && c.verify(x.publicKey));
    assert.ok(c, `${chain.file}: no served certificate continues the path at ${walked.at(-1).subject}`);
    walked.push(c);
  }
  return walked;
}

class Engine {
  constructor(m) {
    this.m = m;
    this.scratch = m._malloc(SCRATCH);
  }
  at(time, fn) {
    const real = Date.now;
    Date.now = () => time;
    try {
      return fn();
    } finally {
      Date.now = real;
    }
  }
  with(bytes, fn) {
    const ptr = this.m._malloc(bytes.length + 1);
    this.m.HEAPU8.set(bytes, ptr);
    this.m.HEAPU8[ptr + bytes.length] = 0;
    try {
      return fn(ptr);
    } finally {
      this.m._free(ptr);
    }
  }
  strerror(code) {
    this.m._tls_strerror(code, this.scratch, 256);
    const end = this.m.HEAPU8.indexOf(0, this.scratch);
    return new TextDecoder().decode(this.m.HEAPU8.subarray(this.scratch, end));
  }
  store(ders) {
    const ptr = this.m._tls_ca_new();
    assert.ok(ptr, this.strerror(this.m._tls_last_error()));
    if (ders.length) {
      const bundle = Buffer.concat(ders);
      const added = this.with(bundle, (p) => this.m._tls_ca_add_bundle(ptr, p, bundle.length));
      assert.ok(added > 0, `tls_ca_add_bundle: ${added} ${this.strerror(added)}`);
    }
    return ptr;
  }
  chainVerify(store, ders, hostname, time = AT) {
    const chain = Buffer.concat(ders);
    const flagsPtr = this.m._malloc(4);
    try {
      const ret = this.with(chain, (c) => this.with(Buffer.from(hostname), (h) => this.at(time, () => this.m._tls_chain_verify(store, c, chain.length, h, flagsPtr))));
      return { ret, flags: new DataView(this.m.HEAPU8.buffer, flagsPtr, 4).getUint32(0, true) };
    } finally {
      this.m._free(flagsPtr);
    }
  }
}

const u16 = (n) => Buffer.of(n >> 8, n & 0xff);
const u24 = (n) => Buffer.of(n >> 16, (n >> 8) & 0xff, n & 0xff);
const vec = (width, bytes) => Buffer.concat([[Buffer.of(bytes.length), u16(bytes.length), u24(bytes.length)][width - 1], bytes]);
const message = (type, body) => Buffer.concat([Buffer.of(type), u24(body.length), body]);
const record = (type, body) => Buffer.concat([Buffer.of(type, 3, 3), u16(body.length), body]);
const sha256 = (...parts) => createHash('sha256').update(Buffer.concat(parts)).digest();
const hmac = (key, data) => createHmac('sha256', key).update(data).digest();
const expandLabel = (secret, label, context, length) =>
  hmac(secret, Buffer.concat([u16(length), vec(1, Buffer.from(`tls13 ${label}`)), vec(1, context), Buffer.of(1)])).subarray(0, length);

function parseHello(msg) {
  const body = msg.subarray(4);
  let at = 34;
  const session = body.subarray(at + 1, at + 1 + body[at]);
  at += 1 + body[at];
  const suites = new Set();
  for (let i = 0; i < body.readUInt16BE(at); i += 2) suites.add(body.readUInt16BE(at + 2 + i));
  at += 2 + body.readUInt16BE(at);
  at += 1 + body[at];
  const exts = new Map();
  for (let p = at + 2; p < body.length; p += 4 + body.readUInt16BE(p + 2)) exts.set(body.readUInt16BE(p), body.subarray(p + 4, p + 4 + body.readUInt16BE(p + 2)));
  const shares = new Map();
  const ks = exts.get(51);
  if (ks) for (let p = 2; p < ks.length; p += 4 + ks.readUInt16BE(p + 2)) shares.set(ks.readUInt16BE(p), ks.subarray(p + 4, p + 4 + ks.readUInt16BE(p + 2)));
  return { session, suites, exts, shares };
}

function keyAgreement(shares) {
  const x25519 = shares.get(0x001d);
  if (x25519) {
    const { publicKey, privateKey } = generateKeyPairSync('x25519');
    const peer = createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x: x25519.toString('base64url') }, format: 'jwk' });
    return { group: 0x001d, share: Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url'), secret: diffieHellman({ privateKey, publicKey: peer }) };
  }
  for (const [group, curve] of [[0x0017, 'prime256v1'], [0x0018, 'secp384r1']]) {
    const peer = shares.get(group);
    if (!peer) continue;
    const ecdh = createECDH(curve);
    const share = ecdh.generateKeys();
    return { group, share, secret: ecdh.computeSecret(peer) };
  }
  throw new Error(`no key share the recorded-chain server can answer: ${[...shares.keys()].join(', ')}`);
}

function tls13Flight(helloMsg, hello, ders) {
  assert.ok(hello.suites.has(0x1301), 'the client offers TLS_AES_128_GCM_SHA256');
  const { group, share, secret } = keyAgreement(hello.shares);
  const exts = Buffer.concat([u16(43), vec(2, u16(0x0304)), u16(51), vec(2, Buffer.concat([u16(group), vec(2, share)]))]);
  const serverHello = message(2, Buffer.concat([u16(0x0303), randomBytes(32), vec(1, hello.session), u16(0x1301), Buffer.of(0), vec(2, exts)]));
  const zeros = Buffer.alloc(32);
  const handshakeSecret = hmac(expandLabel(hmac(zeros, zeros), 'derived', sha256(), 32), secret);
  const transcript = sha256(helloMsg, serverHello);
  const traffic = (label) => {
    const s = expandLabel(handshakeSecret, label, transcript, 32);
    return { key: expandLabel(s, 'key', Buffer.alloc(0), 16), iv: expandLabel(s, 'iv', Buffer.alloc(0), 12) };
  };
  const server = traffic('s hs traffic');
  const certificate = message(11, Buffer.concat([vec(1, Buffer.alloc(0)), vec(3, Buffer.concat(ders.map((d) => Buffer.concat([vec(3, d), u16(0)]))))]));
  const inner = Buffer.concat([message(8, u16(0)), certificate, message(20, Buffer.alloc(32)), Buffer.of(22)]);
  const header = Buffer.concat([Buffer.of(23, 3, 3), u16(inner.length + 16)]);
  const cipher = createCipheriv('aes-128-gcm', server.key, server.iv).setAAD(header);
  const sealed = Buffer.concat([header, cipher.update(inner), cipher.final(), cipher.getAuthTag()]);
  return { bytes: Buffer.concat([record(22, serverHello), sealed]), client: traffic('c hs traffic') };
}

function tls12Flight(hello, ders, leafKey) {
  const suite = leafKey.startsWith('rsa') ? 0xc02f : 0xc02b;
  assert.ok(hello.suites.has(suite), `the client offers 0x${suite.toString(16)}`);
  const exts = hello.suites.has(0x00ff) || hello.exts.has(0xff01) ? Buffer.concat([u16(0xff01), vec(2, Buffer.of(0))]) : Buffer.alloc(0);
  const serverHello = message(2, Buffer.concat([u16(0x0303), randomBytes(32), vec(1, Buffer.alloc(0)), u16(suite), Buffer.of(0), vec(2, exts)]));
  const certificate = message(11, vec(3, Buffer.concat(ders.map((d) => vec(3, d)))));
  return { bytes: record(22, Buffer.concat([serverHello, certificate, message(14, Buffer.alloc(0))])) };
}

function openRecord(keys, header, body) {
  const d = createDecipheriv('aes-128-gcm', keys.key, keys.iv).setAAD(header).setAuthTag(body.subarray(body.length - 16));
  const inner = Buffer.concat([d.update(body.subarray(0, body.length - 16)), d.final()]);
  let end = inner.length - 1;
  while (end > 0 && inner[end] === 0) end--;
  return { type: inner[end], body: inner.subarray(0, end) };
}

const servers = [];
const sockets = new Set();

async function recordedServer(ders, version, leafKey) {
  const connections = [];
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    let pending = Buffer.alloc(0);
    let hello = Buffer.alloc(0);
    let flight;
    const seen = { alerts: [], hello: null };
    connections.push(new Promise((done) => socket.on('close', () => done(seen))));
    socket.on('data', (d) => {
      pending = Buffer.concat([pending, d]);
      while (pending.length >= 5 && pending.length >= 5 + pending.readUInt16BE(3)) {
        const header = pending.subarray(0, 5);
        const body = pending.subarray(5, 5 + pending.readUInt16BE(3));
        pending = pending.subarray(5 + body.length);
        if (!flight && header[0] === 22) {
          hello = Buffer.concat([hello, body]);
          if (hello.length < 4 || hello.length < 4 + hello.readUIntBE(1, 3)) continue;
          const msg = hello.subarray(0, 4 + hello.readUIntBE(1, 3));
          seen.hello = parseHello(msg);
          flight = version === 'TLSv1.3' ? tls13Flight(msg, seen.hello, ders) : tls12Flight(seen.hello, ders, leafKey);
          socket.write(flight.bytes);
        } else if (header[0] === 21) seen.alerts.push(body[1]);
        else if (header[0] === 23 && flight?.client) {
          const opened = openRecord(flight.client, header, body);
          if (opened.type === 21) seen.alerts.push(opened.body[1]);
        }
      }
    });
  });
  servers.push(server);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { port: server.address().port, connections };
}

let engine;
let bundle;
let rootDers;
let version;

before(async () => {
  const dir = packageDir();
  version = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version;
  bundle = readFileSync(join(dir, 'dist/roots.der'));
  rootDers = splitBundle(bundle);
  const { default: createTlsEngine } = await import(pathToFileURL(join(dir, 'dist/slicc-tls-engine.mjs')).href);
  engine = new Engine(await createTlsEngine({ wasmBinary: readFileSync(join(dir, 'dist/slicc-tls-engine.wasm')) }));
  assert.equal(typeof engine.m._tls_client_new, 'function', `${version} has no client sessions`);
});

after(() => {
  for (const socket of sockets) socket.destroy();
  for (const s of servers) s.close();
  if (work) rmSync(work, { recursive: true, force: true });
});

const rootsWithout = (...sha256s) => rootDers.filter((d) => !sha256s.includes(sha256hex(d)));

async function connect(store, servername, port, time) {
  const m = engine.m;
  const s = engine.with(Buffer.from(servername), (n) => m._tls_client_new(store, n, 0, 0, 0));
  assert.ok(s, `tls_client_new: ${engine.strerror(m._tls_last_error())}`);
  const socket = tcp(port, '127.0.0.1');
  const chunks = [];
  let ended = false;
  let wake = () => {};
  socket.on('data', (d) => {
    chunks.push(d);
    wake();
  });
  socket.on('close', () => {
    ended = true;
    wake();
  });
  socket.on('error', () => {});
  const flush = () => {
    while (m._tls_out_size(s) > 0) {
      const n = m._tls_out_take(s, engine.scratch, SCRATCH);
      if (n > 0) socket.write(Buffer.from(m.HEAPU8.subarray(engine.scratch, engine.scratch + n)));
    }
  };
  let result;
  for (;;) {
    result = engine.at(time, () => m._tls_handshake(s));
    flush();
    if (result !== 0) break;
    if (!chunks.length && !ended) await new Promise((r) => (wake = r));
    if (!chunks.length) {
      m._tls_feed_eof(s);
      continue;
    }
    const chunk = Buffer.concat(chunks.splice(0));
    let at = 0;
    while (at < chunk.length) {
      const piece = chunk.subarray(at, at + m._tls_in_room(s));
      at += engine.with(piece, (p) => m._tls_feed(s, p, piece.length));
    }
  }
  const verify = m._tls_verify_result(s) >>> 0;
  await new Promise((r) => socket.end(r));
  m._tls_session_free(s);
  return { result, verify };
}

async function attempt(chain, version, { store, servername = chain.host, ders = chain.ders, time = AT }) {
  const srv = await recordedServer(ders, version, chain.leaf);
  const got = await connect(store, servername, srv.port, time);
  const [seen] = await Promise.all(srv.connections);
  return { ...got, alerts: seen.alerts, hello: seen.hello };
}

const verified = (r) => r.result === UNEXPECTED_MESSAGE && r.verify === 0 && r.alerts.includes(ALERT.unexpected_message);
const describeResult = (r) => `handshake ${r.result} (${engine.strerror(r.result)}), verify 0x${r.verify.toString(16)}, alerts [${r.alerts}]`;

describe('real public chains against the bundled roots.der, served from a local socket at a fixed time (homescoop#1041)', () => {
  test('the recorded chains cover RSA-2048, RSA-4096, ECDSA P-384 and P-521 roots, cross-signed intermediates, an RSA leaf under an ECDSA root and an ECDSA leaf under an RSA root', () => {
    const roots = new Set(chains.map((c) => c.root.key));
    for (const key of ['rsa-2048', 'rsa-4096', 'ecdsa-p384', 'ecdsa-p521']) assert.ok(roots.has(key), `a chain to an ${key} root`);
    assert.ok(chains.some((c) => c.leaf.startsWith('rsa') && c.root.key.startsWith('ecdsa')), 'an RSA leaf under an ECDSA root');
    assert.ok(chains.some((c) => c.leaf.startsWith('ecdsa') && c.root.key.startsWith('rsa')), 'an ECDSA leaf under an RSA root');
    assert.ok(chains.filter((c) => c.crossSigned).length >= 2, 'chains whose cross-signed intermediate reaches a second root');
    for (const c of [...chains, ...removed, { file: RECORDED.removed.roots }]) assert.equal(readFileSync(join(CHAINS, c.file), 'utf8').replace(/-----BEGIN CERTIFICATE-----\n[A-Za-z0-9+/=\n]+-----END CERTIFICATE-----\n/g, ''), '', `${c.file} holds public certificates only`);
  });

  test('every root in roots.der loads: tls_ca_add_bundle adds all of them, and tls_ca_add_der takes each one alone', () => {
    const store = engine.store([]);
    try {
      assert.equal(engine.with(bundle, (p) => engine.m._tls_ca_add_bundle(store, p, bundle.length)), rootDers.length);
      assert.equal(engine.m._tls_ca_count(store), rootDers.length);
    } finally {
      engine.m._tls_ca_free(store);
    }
    const refused = [];
    for (const der of rootDers) {
      const one = engine.store([]);
      const ret = engine.with(der, (p) => engine.m._tls_ca_add_der(one, p, der.length));
      if (ret !== 0) refused.push(`${commonName(new X509Certificate(der))} (${keyName(new X509Certificate(der))}): ${engine.strerror(ret)}`);
      engine.m._tls_ca_free(one);
    }
    assert.deepEqual(refused, [], `${refused.length} of ${rootDers.length} roots refused`);
  });

  for (const chain of chains) {
    const name = `${chain.file.replace(/\.pem$/, '')} (a ${chain.leaf} leaf under ${chain.root.name}, ${chain.root.key})`;

    test(`${name}: the recorded root is in roots.der, and node:crypto walks the served chain to it, valid at ${RECORDED.verifyAt}`, () => {
      const walk = (root) => {
        const trusted = rootDers.map((d) => new X509Certificate(d)).filter((r) => sha256hex(r.raw) === root.sha256);
        assert.equal(trusted.length, 1, `${root.name} (${root.sha256}) is in roots.der`);
        assert.equal(commonName(trusted[0]), root.name);
        assert.equal(keyName(trusted[0]), root.key);
        return walkServed(chain, trusted[0]);
      };
      const walked = walk(chain.root);
      assert.deepEqual(walked.map(label), chain.path);
      assert.equal(keyName(chain.certs[0]), chain.leaf);
      assert.ok(chain.certs[0].checkHost(chain.host), `the leaf names ${chain.host}`);
      for (const c of walked) assert.ok(Date.parse(c.validFrom) < AT && AT < Date.parse(c.validTo), `${label(c)} valid at ${RECORDED.verifyAt}`);
      if (chain.crossSigned) assert.deepEqual(walk(chain.crossSigned.root).map(label), chain.crossSigned.path);
    });

    for (const tls of ['TLSv1.3', 'TLSv1.2']) {
      test(`${name}, ${tls}: a store filled only from roots.der verifies the served chain; an empty store, roots.der without ${chain.root.name}${chain.crossSigned ? ` and ${chain.crossSigned.root.name}` : ''}, a name the leaf lacks and the chain without its first intermediate are refused`, async () => {
        const roots = engine.store(rootDers);
        const empty = engine.store([]);
        const without = engine.store(rootsWithout(chain.root.sha256, ...(chain.crossSigned ? [chain.crossSigned.root.sha256] : [])));
        try {
          const good = await attempt(chain, tls, { store: roots });
          assert.ok(verified(good), `roots.der: ${describeResult(good)}`);
          assert.equal(good.hello.exts.has(0), true, 'SNI sent');
          for (const [label, opts] of [['an empty store', { store: empty }], [`roots.der without ${chain.root.name}`, { store: without }], ['the chain without its first intermediate', { store: roots, ders: chain.ders.filter((_, i) => i !== 1) }]]) {
            const r = await attempt(chain, tls, opts);
            assert.equal(r.result, VERIFY_FAILED, `${label}: ${describeResult(r)}`);
            assert.equal(r.verify & BADCERT.NOT_TRUSTED, BADCERT.NOT_TRUSTED, `${label}: ${describeResult(r)}`);
            assert.deepEqual(r.alerts, [ALERT.unknown_ca], `${label}: ${describeResult(r)}`);
          }
          const other = await attempt(chain, tls, { store: roots, servername: 'other.test' });
          assert.equal(other.result, VERIFY_FAILED, `another name: ${describeResult(other)}`);
          assert.equal(other.verify, BADCERT.CN_MISMATCH, `another name: ${describeResult(other)}`);
          assert.deepEqual(other.alerts, [ALERT.bad_certificate]);
          if (chain.crossSigned) {
            const cross = engine.store(rootsWithout(chain.root.sha256));
            try {
              const r = await attempt(chain, tls, { store: cross });
              assert.ok(verified(r), `roots.der without ${chain.root.name}, through the cross-sign to ${chain.crossSigned.root.name}: ${describeResult(r)}`);
            } finally {
              engine.m._tls_ca_free(cross);
            }
          }
        } finally {
          for (const s of [roots, empty, without]) engine.m._tls_ca_free(s);
        }
      });
    }

    test(`${name}: tls_chain_verify with roots.der is 0/0 for ${chain.host}, CN_MISMATCH for another name, EXPIRED after the leaf's notAfter, FUTURE before its notBefore, and NOT_TRUSTED without each intermediate of the path`, () => {
      const roots = engine.store(rootDers);
      const without = engine.store(rootsWithout(chain.root.sha256));
      try {
        assert.deepEqual(engine.chainVerify(roots, chain.ders, chain.host), { ret: 0, flags: 0 });
        assert.deepEqual(engine.chainVerify(roots, chain.ders, 'other.test'), { ret: 1, flags: BADCERT.CN_MISMATCH });
        const leaf = chain.certs[0];
        assert.deepEqual(engine.chainVerify(roots, chain.ders, chain.host, Date.parse(leaf.validTo) + DAY), { ret: 1, flags: BADCERT.EXPIRED });
        assert.deepEqual(engine.chainVerify(roots, chain.ders, chain.host, Date.parse(leaf.validFrom) - DAY), { ret: 1, flags: BADCERT.FUTURE });
        const cross = engine.chainVerify(without, chain.ders, chain.host);
        if (chain.crossSigned) assert.deepEqual(cross, { ret: 0, flags: 0 }, `through the cross-sign to ${chain.crossSigned.root.name}`);
        else assert.deepEqual(cross, { ret: 1, flags: BADCERT.NOT_TRUSTED }, `without ${chain.root.name}`);
        const onPath = chain.path.slice(1).map((want) => chain.certs.findIndex((c) => label(c) === want));
        for (const i of onPath) {
          const r = engine.chainVerify(roots, chain.ders.filter((_, j) => j !== i), chain.host);
          assert.equal(r.ret, 1, `without ${chain.path[onPath.indexOf(i) + 1]}: ${JSON.stringify(r)}`);
          assert.equal(r.flags & BADCERT.NOT_TRUSTED, BADCERT.NOT_TRUSTED, `without ${chain.path[onPath.indexOf(i) + 1]}: ${JSON.stringify(r)}`);
          assert.notEqual(r.flags, UNVERIFIED);
        }
      } finally {
        engine.m._tls_ca_free(roots);
        engine.m._tls_ca_free(without);
      }
    });
  }

  test('wildcard leaves: *.npmjs.org verifies registry.npmjs.org (any case) and *.kormany.hu www.kormany.hu; neither verifies a name two labels below it or one that only ends in its suffix', () => {
    const roots = engine.store(rootDers);
    try {
      const npm = chains.find((c) => c.file === 'registry.npmjs.org.pem');
      const hu = chains.find((c) => c.file === 'kormany.hu.pem');
      assert.ok(npm.certs[0].subjectAltName.includes('DNS:*.npmjs.org'));
      assert.ok(hu.certs[0].subjectAltName.includes('DNS:*.kormany.hu'));
      for (const [chain, host] of [[npm, 'registry.npmjs.org'], [npm, 'REGISTRY.npmjs.org'], [npm, 'npmjs.org'], [hu, 'www.kormany.hu']]) {
        assert.deepEqual(engine.chainVerify(roots, chain.ders, host), { ret: 0, flags: 0 }, host);
      }
      for (const [chain, host] of [[npm, 'a.registry.npmjs.org'], [npm, 'xnpmjs.org'], [hu, 'a.www.kormany.hu']]) {
        assert.deepEqual(engine.chainVerify(roots, chain.ders, host), { ret: 1, flags: BADCERT.CN_MISMATCH }, host);
      }
    } finally {
      engine.m._tls_ca_free(roots);
    }
  });
});

describe('real public chains to the roots Mozilla no longer trusts for servers: roots.der leaves the root out, so they are refused (homescoop#2828)', () => {
  test('the eight removed roots are recorded once each, and none is in roots.der, by SHA-256', () => {
    assert.equal(removedRoots.length, 8);
    assert.deepEqual(removedRoots.map((c) => [commonName(c), sha256hex(c.raw)]), removed.map((c) => [c.root.name, c.root.sha256]));
    const bundled = new Set(rootDers.map(sha256hex));
    assert.deepEqual(removed.filter((c) => bundled.has(c.root.sha256)).map((c) => c.root.name), [], `removed roots still in ${version}'s roots.der`);
  });

  for (const chain of removed) {
    const root = removedRoots.find((c) => sha256hex(c.raw) === chain.root.sha256);
    const time = Date.parse(chain.verifyAt);

    test(`${chain.host} (a ${chain.leaf} leaf under ${chain.root.name}, ${chain.root.key}; Mozilla bug ${chain.bug}): NOT_TRUSTED from tls_chain_verify and a TLS 1.3 and 1.2 session with roots.der, and verified once the root is added back`, async () => {
      assert.equal(keyName(root), chain.root.key);
      const walked = walkServed(chain, root);
      assert.deepEqual(walked.map(label), chain.path);
      for (const c of [...walked, root]) assert.ok(Date.parse(c.validFrom) < time && time < Date.parse(c.validTo), `${label(c)} valid at ${chain.verifyAt}`);
      const roots = engine.store(rootDers);
      const withRoot = engine.store([...rootDers, root.raw]);
      try {
        assert.deepEqual(engine.chainVerify(roots, chain.ders, chain.host, time), { ret: 1, flags: BADCERT.NOT_TRUSTED }, `${version}'s roots.der`);
        assert.deepEqual(engine.chainVerify(withRoot, chain.ders, chain.host, time), { ret: 0, flags: 0 }, `${version}'s roots.der and ${chain.root.name}`);
        for (const tls of ['TLSv1.3', 'TLSv1.2']) {
          const refused = await attempt(chain, tls, { store: roots, time });
          assert.equal(refused.result, VERIFY_FAILED, `${tls}, roots.der: ${describeResult(refused)}`);
          assert.equal(refused.verify, BADCERT.NOT_TRUSTED, `${tls}, roots.der: ${describeResult(refused)}`);
          assert.deepEqual(refused.alerts, [ALERT.unknown_ca], `${tls}, roots.der: ${describeResult(refused)}`);
          const good = await attempt(chain, tls, { store: withRoot, time });
          assert.ok(verified(good), `${tls}, roots.der and ${chain.root.name}: ${describeResult(good)}`);
        }
      } finally {
        engine.m._tls_ca_free(roots);
        engine.m._tls_ca_free(withRoot);
      }
    });
  }
});
