import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { createPublicKey, generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Duplex } from 'node:stream';
import { after, before, describe, test } from 'node:test';
import { connect } from 'node:tls';
import { pathToFileURL } from 'node:url';
import { makeCa, pem, selfSigned } from './x509.mjs';

const SCRATCH = 64 * 1024;
const EOF = -1;
const BADARG = -3;
const TOO_LARGE = -0x10000;
const REQUEST_CERT = 1;
const REQUIRE_CERT = 2;
const NOT_TRUSTED = 0x08;
const EXPIRED = 0x01;
const CLIENT_AUTH = '1.3.6.1.5.5.7.3.2';
const NEW_EXPORTS = ['_tls_leaf_import', '_tls_server_new', '_tls_sni'];
const SELECT = 4;
const SELECT_PENDING = -4;

let work;
function packageDir() {
  if (process.env.TLS_ENGINE_PACKAGE) return resolve(process.env.TLS_ENGINE_PACKAGE);
  const tgz = resolve(process.env.TLS_ENGINE_TGZ || '.homescoop-out/package.tgz');
  work = mkdtempSync(join(tmpdir(), 'tls-engine-server-'));
  const r = spawnSync('tar', ['-xzf', tgz, '-C', work], { encoding: 'utf8' });
  assert.equal(r.status, 0, `tar -xzf ${tgz}: ${r.stderr}`);
  return join(work, 'package');
}

const wireAlpn = (names) => Buffer.concat(names.map((n) => Buffer.concat([Buffer.of(n.length), Buffer.from(n)])));
const keyBytes = (key) => (typeof key === 'string' ? Buffer.concat([Buffer.from(key), Buffer.of(0)]) : Buffer.from(key));

class Engine {
  constructor(m) {
    this.m = m;
    this.scratch = m._malloc(SCRATCH);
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
  into(fn) {
    const n = fn(this.scratch, SCRATCH);
    return n > 0 ? this.m.HEAPU8.slice(this.scratch, this.scratch + n) : n;
  }
  text(fn) {
    const out = this.into(fn);
    return out instanceof Uint8Array ? new TextDecoder().decode(out) : out;
  }
  strerror(code) {
    this.m._tls_strerror(code, this.scratch, 256);
    const end = this.m.HEAPU8.indexOf(0, this.scratch);
    return new TextDecoder().decode(this.m.HEAPU8.subarray(this.scratch, end));
  }
  get error() {
    return this.m._tls_last_error();
  }
  store(ders) {
    const ptr = this.m._tls_ca_new();
    assert.ok(ptr);
    for (const der of ders) assert.equal(this.with(der, (p) => this.m._tls_ca_add_der(ptr, p, der.length)), 0);
    return ptr;
  }
  importLeaf(chain, key, pass = '') {
    const der = Buffer.concat(chain.map((c) => Buffer.from(c)));
    const k = keyBytes(key);
    const passBytes = Buffer.from(pass);
    const kp = this.m._malloc(k.length);
    this.m.HEAPU8.set(k, kp);
    const pp = this.m._malloc(passBytes.length + 1);
    this.m.HEAPU8.set(passBytes, pp);
    try {
      const leaf = der.length
        ? this.with(der, (c) => this.m._tls_leaf_import(c, der.length, kp, k.length, pp, passBytes.length))
        : this.m._tls_leaf_import(0, 0, kp, k.length, pp, passBytes.length);
      const wiped = this.m.HEAPU8.subarray(kp, kp + k.length).every((b) => b === 0) && this.m.HEAPU8.subarray(pp, pp + passBytes.length).every((b) => b === 0);
      return { leaf, error: leaf ? 0 : this.error, wiped };
    } finally {
      this.m._free(kp);
      this.m._free(pp);
    }
  }
  server(leaf, { alpn = [], ca = 0, flags = 0 } = {}) {
    const wire = wireAlpn(alpn);
    const ptr = wire.length
      ? this.with(wire, (a) => this.m._tls_server_new(leaf, a, wire.length, ca, flags))
      : this.m._tls_server_new(leaf, 0, 0, ca, flags);
    return ptr ? new Session(this, ptr) : null;
  }
}

class Session {
  constructor(e, ptr) {
    this.e = e;
    this.m = e.m;
    this.ptr = ptr;
  }
  feed(bytes) {
    return this.e.with(bytes, (p) => this.m._tls_feed(this.ptr, p, bytes.length));
  }
  read() {
    const out = this.e.into((p, max) => this.m._tls_read(this.ptr, p, max));
    if (out instanceof Uint8Array) return out;
    if (out === 0) return 'more';
    if (out === EOF) return 'eof';
    return out;
  }
  write(bytes) {
    return this.e.with(bytes, (p) => this.m._tls_write(this.ptr, p, bytes.length));
  }
  take() {
    if (this.m._tls_out_size(this.ptr) === 0) return null;
    const out = this.e.into((p, max) => this.m._tls_out_take(this.ptr, p, max));
    return out instanceof Uint8Array ? out : null;
  }
  get done() {
    return this.m._tls_handshake_done(this.ptr) !== 0;
  }
  get alpn() {
    const out = this.e.text((p, max) => this.m._tls_alpn(this.ptr, p, max));
    return out === 0 ? '' : out;
  }
  get sni() {
    const out = this.e.text((p, max) => this.m._tls_sni(this.ptr, p, max));
    return out === 0 ? '' : out;
  }
  get version() {
    return this.m._tls_version(this.ptr);
  }
  get clientAlpn() {
    const out = this.e.into((p, max) => this.m._tls_client_alpn(this.ptr, p, max));
    if (!(out instanceof Uint8Array)) return out === 0 ? [] : out;
    const names = [];
    for (let at = 0; at < out.length; at += 1 + out[at]) names.push(new TextDecoder().decode(out.subarray(at + 1, at + 1 + out[at])));
    return names;
  }
  handshake() {
    return this.m._tls_handshake(this.ptr);
  }
  select(leaf, alpn = '') {
    const name = Buffer.from(alpn);
    return name.length ? this.e.with(name, (a) => this.m._tls_server_select(this.ptr, leaf, a, name.length)) : this.m._tls_server_select(this.ptr, leaf, 0, 0);
  }
  select2(leaf, alpn, ca, flags) {
    const name = Buffer.from(alpn);
    return name.length ? this.e.with(name, (a) => this.m._tls_server_select2(this.ptr, leaf, a, name.length, ca, flags)) : this.m._tls_server_select2(this.ptr, leaf, 0, 0, ca, flags);
  }
  refuse(alert) {
    return this.m._tls_server_refuse(this.ptr, alert);
  }
  get verify() {
    return this.m._tls_verify_result(this.ptr);
  }
  get peers() {
    const n = this.m._tls_peer_count(this.ptr);
    const out = [];
    for (let i = 0; i < n; i++) out.push(Buffer.from(this.e.into((p, max) => this.m._tls_peer_der(this.ptr, i, p, max))));
    return out;
  }
  free() {
    this.m._tls_session_free(this.ptr);
  }
}

function tunnel(session, onSelect) {
  let pending = Buffer.alloc(0);
  let ended = false;
  const state = { error: null, eof: false };
  const wire = new Duplex({
    read() {},
    write(chunk, _enc, cb) {
      pending = Buffer.concat([pending, chunk]);
      pump();
      cb();
    },
    final(cb) {
      ended = true;
      pump();
      cb();
    },
  });
  const flush = () => {
    for (let out = session.take(); out; out = session.take()) wire.push(Buffer.from(out));
  };
  function pump() {
    for (;;) {
      if (state.error !== null || state.eof) return;
      if (pending.length) pending = pending.subarray(session.feed(pending));
      const got = session.read();
      flush();
      if (got instanceof Uint8Array) {
        for (let at = 0; at < got.length; ) {
          const n = session.write(Buffer.from(got.subarray(at)));
          assert.ok(n >= 0, `tls_write: ${n}`);
          flush();
          at += n;
        }
        continue;
      }
      if (got === SELECT_PENDING && onSelect && !state.selected) {
        state.selected = true;
        onSelect(session);
        flush();
        continue;
      }
      if (got === 'eof' || typeof got === 'number') {
        if (got === 'eof') state.eof = true;
        else state.error = got;
        wire.push(null);
        return;
      }
      if (pending.length) continue;
      if (ended) {
        session.m._tls_feed_eof(session.ptr);
        ended = false;
        continue;
      }
      return;
    }
  }
  return { wire, state };
}

function echo(socket, text) {
  return new Promise((resolve, reject) => {
    let got = '';
    const onData = (d) => {
      got += d;
      if (got.length >= text.length) {
        socket.off('data', onData);
        resolve(got);
      }
    };
    socket.on('data', onData);
    socket.once('error', reject);
    socket.once('end', () => resolve(got));
    socket.write(text);
  });
}

async function serve(session, { anyName, onSelect, ...options }) {
  const { wire, state } = tunnel(session, onSelect);
  const socket = connect({ socket: wire, ...options, ...(anyName ? { checkServerIdentity: () => undefined } : {}) });
  const outcome = await new Promise((resolve) => {
    socket.once('secureConnect', () => resolve({ ok: true }));
    socket.once('error', (err) => resolve({ ok: false, err }));
  });
  if (outcome.ok) {
    try {
      outcome.echoed = await echo(socket, 'ping');
    } catch (err) {
      outcome.ok = false;
      outcome.err = err;
    }
  }
  socket.destroy();
  return { ...outcome, state, alpn: socket.alpnProtocol, authorized: socket.authorized };
}

const served = (r) => r.ok && r.echoed === 'ping' && r.state.error === null;

let engine;
let packageVersion;
let rootsDer;
let wasm;
let createTlsEngine;
let clientCa;
let clientStore;
let ecLeaf;
let rsaLeaf;

before(async () => {
  const dir = packageDir();
  const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  console.log(`server-api: ${manifest.name}@${manifest.version} from ${dir}`);
  packageVersion = manifest.version;
  rootsDer = readFileSync(join(dir, 'dist/roots.der'));
  ({ default: createTlsEngine } = await import(pathToFileURL(join(dir, 'dist/slicc-tls-engine.mjs')).href));
  wasm = readFileSync(join(dir, 'dist/slicc-tls-engine.wasm'));
  engine = new Engine(await createTlsEngine({ wasmBinary: wasm }));
  for (const name of NEW_EXPORTS) assert.equal(typeof engine.m[name], 'function', `${manifest.version} has no ${name}`);
  clientCa = makeCa('homescoop tls-engine client CA');
  clientStore = engine.store([clientCa.der]);
  ecLeaf = selfSigned('server.test');
  rsaLeaf = selfSigned('server.test', { type: 'rsa', modulusLength: 2048 });
});

after(() => {
  if (work) rmSync(work, { recursive: true, force: true });
});

function imported(cert, key = cert.key.export({ type: 'pkcs8', format: 'pem' }), pass) {
  const r = engine.importLeaf([cert.der], key, pass);
  assert.ok(r.leaf, `tls_leaf_import: ${r.error} ${engine.strerror(r.error)}`);
  assert.equal(r.wiped, true, 'the key and passphrase bytes are wiped');
  return r.leaf;
}

function clientCert(ca = clientCa, cn = 'client.test', eku = CLIENT_AUTH) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-384' });
  const der = ca.issue(cn, publicKey.export({ type: 'spki', format: 'der' }), { eku });
  return { der, cert: pem(der), key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
}

describe('tls_leaf_import: the caller\'s chain and key (homescoop#1638)', () => {
  for (const [kind, version] of [['EC', 'TLSv1.3'], ['EC', 'TLSv1.2'], ['RSA', 'TLSv1.3'], ['RSA', 'TLSv1.2']]) {
    test(`an imported ${kind} leaf serves Node's tls.connect with ca set to the self-signed cert over ${version}`, async () => {
      const cert = kind === 'EC' ? ecLeaf : rsaLeaf;
      const leaf = imported(cert);
      const session = engine.server(leaf);
      engine.m._tls_leaf_free(leaf);
      assert.ok(session, `tls_server_new: ${engine.strerror(engine.error)}`);
      const r = await serve(session, { servername: 'server.test', ca: cert.pem, minVersion: version, maxVersion: version });
      assert.ok(served(r), `handshake: ${r.err?.code ?? r.err} engine ${r.state.error} ${engine.strerror(r.state.error ?? 0)}`);
      assert.equal(r.authorized, true);
      assert.equal(session.version, version === 'TLSv1.3' ? 0x0304 : 0x0303);
      assert.equal(session.alpn, '', 'no ALPN offered, none agreed');
      session.free();
    });
  }

  test('key forms: PKCS#8 DER and PEM, encrypted PKCS#8 with its passphrase, PKCS#1, SEC1, P-256; the chain goes out whole', async () => {
    const rsaKey = rsaLeaf.key;
    const forms = [
      ['RSA PKCS#8 DER', rsaLeaf, rsaKey.export({ type: 'pkcs8', format: 'der' })],
      ['RSA PKCS#1 PEM', rsaLeaf, rsaKey.export({ type: 'pkcs1', format: 'pem' })],
      ['RSA PKCS#1 DER', rsaLeaf, rsaKey.export({ type: 'pkcs1', format: 'der' })],
      ['RSA encrypted PKCS#8 PEM', rsaLeaf, rsaKey.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'rsa secret' }), 'rsa secret'],
      ['EC SEC1 PEM', ecLeaf, ecLeaf.key.export({ type: 'sec1', format: 'pem' })],
      ['EC SEC1 DER', ecLeaf, ecLeaf.key.export({ type: 'sec1', format: 'der' })],
      ['EC encrypted PKCS#8 PEM', ecLeaf, ecLeaf.key.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'ec secret' }), 'ec secret'],
    ];
    for (const [form, cert, key, pass] of forms) {
      const r = engine.importLeaf([cert.der], key, pass);
      assert.ok(r.leaf, `${form}: ${r.error} ${engine.strerror(r.error)}`);
      assert.equal(r.wiped, true, form);
      engine.m._tls_leaf_free(r.leaf);
    }
    const p256 = selfSigned('p256.test', { type: 'ec', namedCurve: 'P-256' });
    const leaf256 = imported(p256);
    const s256 = engine.server(leaf256);
    engine.m._tls_leaf_free(leaf256);
    assert.ok(served(await serve(s256, { servername: 'p256.test', ca: p256.pem })), 'P-256 leaf');
    s256.free();
    const root = makeCa('homescoop tls-engine server root', { pathLen: 1 });
    const mid = makeCa('homescoop tls-engine server intermediate', { parent: root });
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-384' });
    const leafDer = mid.issue('chain.test', publicKey.export({ type: 'spki', format: 'der' }));
    const r = engine.importLeaf([leafDer, mid.der], privateKey.export({ type: 'pkcs8', format: 'der' }));
    assert.ok(r.leaf, engine.strerror(r.error));
    const s = engine.server(r.leaf);
    engine.m._tls_leaf_free(r.leaf);
    const got = await serve(s, { servername: 'chain.test', ca: root.pem });
    assert.ok(served(got), `a root-only client and the imported chain: ${got.err?.code}`);
    s.free();
  });

  test('refused at import: a wrong passphrase, a key for another certificate, an RSA key over 8192 bits, an empty chain or key; no key bytes in tls_strerror', () => {
    const secret = 'correct horse battery staple';
    const locked = rsaLeaf.key.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: secret });
    const keyText = rsaLeaf.key.export({ type: 'pkcs8', format: 'pem' });
    const keyDerHex = rsaLeaf.key.export({ type: 'pkcs8', format: 'der' }).toString('hex');
    const texts = [];
    const wrong = engine.importLeaf([rsaLeaf.der], locked, 'not the passphrase');
    assert.equal(wrong.leaf, 0, 'a wrong passphrase');
    assert.ok(wrong.error < 0 && wrong.error !== BADARG, `a wrong passphrase is Mbed TLS's error: ${wrong.error}`);
    assert.match(engine.strerror(wrong.error), /^PK - /);
    assert.equal(wrong.wiped, true);
    texts.push(engine.strerror(wrong.error));
    const none = engine.importLeaf([rsaLeaf.der], locked);
    assert.equal(none.leaf, 0, 'an encrypted key without its passphrase');
    texts.push(engine.strerror(none.error));
    for (const [cert, other] of [[rsaLeaf, generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey], [ecLeaf, generateKeyPairSync('ec', { namedCurve: 'P-384' }).privateKey], [ecLeaf, rsaLeaf.key]]) {
      const r = engine.importLeaf([cert.der], other.export({ type: 'pkcs8', format: 'pem' }));
      assert.equal(r.leaf, 0, 'a key for another certificate');
      assert.equal(r.error, BADARG, `a key for another certificate: ${r.error} ${engine.strerror(r.error)}`);
      assert.equal(r.wiped, true);
      texts.push(engine.strerror(r.error));
    }
    const modulus = randomBytes(1025);
    modulus[0] = 0x80;
    modulus[1024] |= 1;
    const huge = createPublicKey({ key: { kty: 'RSA', n: modulus.toString('base64url'), e: 'AQAB' }, format: 'jwk' });
    const big = makeCa('homescoop tls-engine big CA').issue('rsa8200.test', huge.export({ type: 'spki', format: 'der' }));
    const tooLarge = engine.importLeaf([big], keyText);
    assert.equal(tooLarge.leaf, 0);
    assert.equal(tooLarge.error, TOO_LARGE, `an 8200-bit RSA leaf: ${tooLarge.error} ${engine.strerror(tooLarge.error)}`);
    texts.push(engine.strerror(tooLarge.error));
    assert.equal(engine.importLeaf([], keyText).error, BADARG, 'no chain');
    assert.equal(engine.importLeaf([rsaLeaf.der], new Uint8Array(0)).error, BADARG, 'no key');
    assert.ok(engine.importLeaf([Buffer.from('not a certificate')], keyText).error < 0, 'a chain that is not DER');
    const body = keyText.split('\n').filter((l) => l && !l.startsWith('-----')).join('');
    for (const text of texts) {
      assert.doesNotMatch(text, /UNKNOWN ERROR CODE/, text);
      assert.ok(!text.includes(secret) && !text.includes('not the passphrase'), `a passphrase in ${text}`);
      for (let i = 0; i + 16 <= body.length; i += 16) assert.ok(!text.includes(body.slice(i, i + 16)), `key bytes in ${text}`);
      for (let i = 0; i + 16 <= keyDerHex.length; i += 16) assert.ok(!text.toLowerCase().includes(keyDerHex.slice(i, i + 16)), `key bytes in ${text}`);
    }
  });

  test('an imported leaf serves many sessions, outlives its tls_leaf_free while a session holds it, and 300 cycles keep the heap where it was', async () => {
    const leaf = imported(ecLeaf);
    const a = engine.server(leaf);
    const b = engine.server(leaf);
    engine.m._tls_leaf_free(leaf);
    for (const s of [a, b]) {
      assert.ok(served(await serve(s, { servername: 'server.test', ca: ecLeaf.pem })));
      s.free();
    }
    const key = ecLeaf.key.export({ type: 'pkcs8', format: 'der' });
    const cycle = () => {
      const r = engine.importLeaf([ecLeaf.der], key);
      const s = engine.server(r.leaf, { alpn: ['h2'], ca: clientStore, flags: REQUIRE_CERT });
      engine.m._tls_leaf_free(r.leaf);
      s.free();
    };
    for (let i = 0; i < 50; i++) cycle();
    const heap = engine.m.HEAPU8.length;
    for (let i = 0; i < 300; i++) cycle();
    assert.equal(engine.m.HEAPU8.length, heap, 'the heap grew');
  });
});

describe('tls_server_new: ALPN, SNI, client certificates (homescoop#1638)', () => {
  test('ALPN: with ["h2", "http/1.1"] offered, the client\'s choice is agreed (the server\'s order when the client offers both) and tls_alpn gives it', async () => {
    const leaf = imported(ecLeaf);
    for (const [offered, agreed] of [[['http/1.1'], 'http/1.1'], [['h2'], 'h2'], [['h2', 'http/1.1'], 'h2'], [['http/1.1', 'h2'], 'h2'], [[], '']]) {
      for (const version of ['TLSv1.3', 'TLSv1.2']) {
        const s = engine.server(leaf, { alpn: ['h2', 'http/1.1'] });
        const r = await serve(s, { servername: 'server.test', ca: ecLeaf.pem, ALPNProtocols: offered.length ? offered : undefined, minVersion: version, maxVersion: version });
        assert.ok(served(r), `${offered} ${version}: ${r.err?.code}`);
        assert.equal(s.alpn, agreed, `${offered} ${version}: tls_alpn`);
        assert.equal(r.alpn || '', agreed, `${offered} ${version}: the client's view`);
        s.free();
      }
    }
    engine.m._tls_leaf_free(leaf);
  });

  test('ALPN mismatch: a client offering none of the server\'s protocols fails the handshake (no_application_protocol); a server offering none agrees none', async () => {
    const leaf = imported(ecLeaf);
    for (const version of ['TLSv1.3', 'TLSv1.2']) {
      const s = engine.server(leaf, { alpn: ['h2', 'http/1.1'] });
      const r = await serve(s, { servername: 'server.test', ca: ecLeaf.pem, ALPNProtocols: ['spdy/3'], minVersion: version, maxVersion: version });
      assert.equal(r.ok, false, `${version}: a mismatched ALPN was served`);
      assert.match(String(r.err?.code), /NO_APPLICATION_PROTOCOL/, `${version}: ${r.err?.code} ${r.err?.message}`);
      assert.ok(r.state.error < 0, `${version}: the engine reported no error`);
      assert.equal(s.done, false);
      s.free();
      const plain = engine.server(leaf);
      const p = await serve(plain, { servername: 'server.test', ca: ecLeaf.pem, ALPNProtocols: ['spdy/3'], minVersion: version, maxVersion: version });
      assert.ok(served(p), `${version}: no ALPN on the server`);
      assert.equal(plain.alpn, '');
      plain.free();
    }
    for (const bad of [Buffer.of(0), Buffer.of(5, 0x68), Buffer.of(2, 0x68, 0x32, 0)]) {
      assert.equal(engine.with(bad, (a) => engine.m._tls_server_new(leaf, a, bad.length, 0, 0)), 0, `ALPN wire ${bad.toString('hex')}`);
      assert.equal(engine.error, BADARG);
    }
    engine.m._tls_leaf_free(leaf);
  });

  test('SNI: tls_sni gives the client\'s servername, with no requirement on it, and is empty when the client sends none', async () => {
    const leaf = imported(ecLeaf);
    for (const [servername, sni] of [['server.test', 'server.test'], ['Other.Example', 'Other.Example'], ['', '']]) {
      const s = engine.server(leaf);
      assert.equal(s.sni, '', 'none before the handshake');
      const r = await serve(s, { servername: servername || undefined, host: servername ? undefined : '127.0.0.1', ca: ecLeaf.pem, anyName: true });
      assert.ok(served(r), `${servername || 'no SNI'}: ${r.err?.code}`);
      assert.equal(s.sni, sni);
      assert.equal(engine.m._tls_sni(s.ptr, engine.scratch, 2), sni.length > 2 ? BADARG : sni.length, 'a buffer too small');
      s.free();
    }
    engine.m._tls_leaf_free(leaf);
  });

  for (const version of ['TLSv1.3', 'TLSv1.2']) {
    test(`client certificates over ${version}: REQUIRE_CERT refuses a client without one, one from another CA and a serverAuth-only one, and passes one from client_ca (tls_peer_der gives it); REQUEST_CERT passes without one`, async () => {
      const leaf = imported(ecLeaf);
      const good = clientCert();
      const stranger = clientCert(makeCa('homescoop tls-engine stranger CA'), 'stranger.test');
      const serverOnly = clientCert(clientCa, 'server-only.test', '1.3.6.1.5.5.7.3.1');
      const base = { servername: 'server.test', ca: ecLeaf.pem, minVersion: version, maxVersion: version };
      const run = async (flags, opts) => {
        const s = engine.server(leaf, { ca: clientStore, flags });
        assert.ok(s, engine.strerror(engine.error));
        const r = await serve(s, { ...base, ...opts });
        return { s, r };
      };
      const required = await run(REQUIRE_CERT, { cert: good.cert, key: good.key });
      assert.ok(served(required.r), `REQUIRE_CERT with a client_ca cert: ${required.r.err?.code} ${engine.strerror(required.r.state.error ?? 0)}`);
      assert.equal(required.s.verify, 0);
      assert.equal(required.s.peers.length, 1);
      assert.deepEqual(required.s.peers[0], Buffer.from(good.der));
      required.s.free();
      for (const [label, opts] of [['no certificate', {}], ['a certificate from another CA', { cert: stranger.cert, key: stranger.key }], ['a serverAuth-only certificate from client_ca', { cert: serverOnly.cert, key: serverOnly.key }]]) {
        const { s, r } = await run(REQUIRE_CERT, opts);
        assert.equal(served(r), false, `REQUIRE_CERT with ${label} was served`);
        assert.ok(r.state.error < 0, `REQUIRE_CERT with ${label}: the engine reported no error`);
        assert.equal(s.done, false, `REQUIRE_CERT with ${label}: the handshake finished`);
        s.free();
      }
      const bare = await run(REQUEST_CERT, {});
      assert.ok(served(bare.r), `REQUEST_CERT without a certificate: ${bare.r.err?.code}`);
      assert.equal(bare.s.peers.length, 0);
      bare.s.free();
      const offered = await run(REQUEST_CERT, { cert: good.cert, key: good.key });
      assert.ok(served(offered.r));
      assert.equal(offered.s.verify, 0);
      assert.deepEqual(offered.s.peers[0], Buffer.from(good.der));
      offered.s.free();
      const untrusted = await run(REQUEST_CERT, { cert: stranger.cert, key: stranger.key });
      assert.ok(served(untrusted.r), 'REQUEST_CERT leaves an untrusted certificate to the caller');
      assert.ok(untrusted.s.verify & NOT_TRUSTED, `tls_verify_result ${untrusted.s.verify}`);
      untrusted.s.free();
      const unasked = engine.server(leaf);
      const u = await serve(unasked, { ...base, cert: good.cert, key: good.key });
      assert.ok(served(u));
      assert.equal(unasked.peers.length, 0, 'no client certificate asked for without flags');
      unasked.free();
      engine.m._tls_leaf_free(leaf);
    });
  }

  test('refused: an unknown flag, both cert flags, a cert flag without client_ca, a leaf without a chain; tls_client_cert on a server session', () => {
    const leaf = imported(ecLeaf);
    for (const [flags, ca] of [[3, clientStore], [7, clientStore], [64, clientStore], [-1, clientStore], [REQUEST_CERT, 0], [REQUIRE_CERT, 0], [REQUIRE_CERT | 4, 0]]) {
      assert.equal(engine.m._tls_server_new(leaf, 0, 0, ca, flags), 0, `flags ${flags} ca ${ca}`);
      assert.equal(engine.error, BADARG);
    }
    const bare = engine.m._tls_leaf_new();
    assert.equal(engine.m._tls_server_new(bare, 0, 0, 0, 0), 0, 'a leaf without a chain');
    assert.equal(engine.error, BADARG);
    assert.equal(engine.m._tls_server_new(0, 0, 0, 0, 0), 0, 'no leaf');
    engine.m._tls_leaf_free(bare);
    const s = engine.server(leaf, { ca: clientStore });
    assert.ok(s, 'client_ca with flags 0 is a session that asks for nothing');
    const good = clientCert();
    const k = keyBytes(good.key);
    assert.equal(engine.with(good.der, (c) => engine.with(k, (kp) => engine.m._tls_client_cert(s.ptr, c, good.der.length, kp, k.length, 0, 0))), BADARG);
    s.free();
    engine.m._tls_leaf_free(leaf);
  });

  test('the MITM path is unchanged: tls_session_new still requires the SNI to name its host, and tls_sni gives it', async () => {
    const ca = makeCa('homescoop tls-engine mitm CA');
    const leaf = engine.m._tls_leaf_new();
    const spki = engine.into((p, max) => engine.m._tls_leaf_spki(leaf, p, max));
    const der = ca.issue('mitm.test', spki);
    assert.equal(engine.with(der, (p) => engine.m._tls_leaf_add_cert(leaf, p, der.length)), 0);
    const open = (host) => new Session(engine, engine.with(Buffer.from(host), (p) => engine.m._tls_session_new(leaf, p)));
    const s = open('mitm.test');
    const r = await serve(s, { servername: 'mitm.test', ca: ca.pem, ALPNProtocols: ['h2', 'http/1.1'] });
    assert.ok(served(r));
    assert.equal(r.alpn, 'http/1.1');
    assert.equal(s.sni, 'mitm.test');
    s.free();
    const evil = open('mitm.test');
    const e = await serve(evil, { servername: 'evil.test', ca: ca.pem });
    assert.equal(served(e), false, 'another host\'s SNI');
    evil.free();
    engine.m._tls_leaf_free(leaf);
  });
});

const FATAL_ALERT = -0x7780;
const ALERT = { handshake_failure: 40, unsupported_certificate: 43, unknown_ca: 48, certificate_required: 116, no_application_protocol: 120 };

function openssl(args, input) {
  return new Promise((resolve) => {
    const child = execFile('openssl', args, { timeout: 20_000, encoding: 'utf8' }, (err, stdout, stderr) => resolve({ err, out: `${stdout}\n${stderr}` }));
    child.stdin.end(input);
  });
}

async function listenSessions(make) {
  const sessions = [];
  const sockets = new Set();
  const srv = createServer((socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    const session = make();
    sessions.push(session);
    const { wire } = tunnel(session);
    socket.pipe(wire);
    wire.pipe(socket);
  });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  return {
    port: srv.address().port,
    sessions,
    async close() {
      for (const s of sockets) s.destroy();
      await new Promise((resolve) => srv.close(resolve));
      for (const s of sessions) s.free();
    },
  };
}

function engineClient(store, servername, alpn = []) {
  const wire = wireAlpn(alpn);
  const name = Buffer.from(`${servername}\0`);
  const ptr = engine.with(name, (n) => (wire.length ? engine.with(wire, (a) => engine.m._tls_client_new(store, n, a, wire.length, 0)) : engine.m._tls_client_new(store, n, 0, 0, 0)));
  assert.ok(ptr, `tls_client_new: ${engine.strerror(engine.error)}`);
  return new Session(engine, ptr);
}

function converse(client, server) {
  let clientDone = false;
  let clientResult = 0;
  let serverResult = 0;
  for (let round = 0; round < 64; round++) {
    if (clientResult === 0) {
      if (!clientDone) {
        const h = engine.m._tls_handshake(client.ptr);
        if (h === 1) clientDone = true;
        else if (h < 0) clientResult = h;
      }
      if (clientDone && clientResult === 0) {
        const r = client.read();
        if (typeof r === 'number') clientResult = r;
        else if (r instanceof Uint8Array) clientResult = r.length;
      }
    }
    let moved = false;
    for (let out = client.take(); out; out = client.take()) {
      server.feed(out);
      moved = true;
    }
    if (serverResult === 0) {
      const r = server.read();
      if (typeof r === 'number') serverResult = r;
    }
    for (let out = server.take(); out; out = server.take()) {
      client.feed(out);
      moved = true;
    }
    if (!moved && (clientResult !== 0 || serverResult !== 0)) break;
  }
  const outcome = { clientDone, clientResult, serverResult, alert: engine.m._tls_last_alert(client.ptr), serverDone: server.done, serverVerify: server.verify };
  client.free();
  server.free();
  return outcome;
}

describe('refusal alerts: the client reads the alert a refusing server session sends (homescoop#1765)', () => {
  let dir;
  let serverCa;
  let serverLeaf;
  let files;

  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'tls-engine-alerts-'));
    serverCa = makeCa('homescoop tls-engine alerts server CA');
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-384' });
    const der = serverCa.issue('server.test', publicKey.export({ type: 'spki', format: 'der' }));
    serverLeaf = { der, key: privateKey.export({ type: 'pkcs8', format: 'der' }) };
    const stranger = clientCert(makeCa('homescoop tls-engine alerts stranger CA'), 'stranger.test');
    const serverOnly = clientCert(clientCa, 'server-only.test', '1.3.6.1.5.5.7.3.1');
    files = { ca: join(dir, 'ca.pem'), strangerCert: join(dir, 'stranger.pem'), strangerKey: join(dir, 'stranger.key'), serverOnlyCert: join(dir, 'server-only.pem'), serverOnlyKey: join(dir, 'server-only.key') };
    writeFileSync(files.ca, serverCa.pem);
    writeFileSync(files.strangerCert, stranger.cert);
    writeFileSync(files.strangerKey, stranger.key);
    writeFileSync(files.serverOnlyCert, serverOnly.cert);
    writeFileSync(files.serverOnlyKey, serverOnly.key);
    files.stranger = stranger;
    files.serverOnly = serverOnly;
  });

  after(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  const newServer = (opts) => {
    const r = engine.importLeaf([serverLeaf.der], serverLeaf.key);
    assert.ok(r.leaf, engine.strerror(r.error));
    const s = engine.server(r.leaf, opts);
    engine.m._tls_leaf_free(r.leaf);
    assert.ok(s, engine.strerror(engine.error));
    return s;
  };

  const cases = [
    ['TLSv1.3', 'no certificate', {}, ALERT.certificate_required],
    ['TLSv1.3', 'a certificate from another CA', { who: 'stranger' }, ALERT.unknown_ca],
    ['TLSv1.3', 'a serverAuth-only certificate', { who: 'serverOnly' }, ALERT.unsupported_certificate],
    ['TLSv1.2', 'no certificate', {}, ALERT.handshake_failure],
    ['TLSv1.2', 'a certificate from another CA', { who: 'stranger' }, ALERT.unknown_ca],
    ['TLSv1.2', 'a serverAuth-only certificate', { who: 'serverOnly' }, ALERT.unsupported_certificate],
  ];

  for (const [version, label, { who }, alert] of cases) {
    test(`REQUIRE_CERT over ${version}, ${label}: openssl s_client reads alert ${alert}, never a bad record MAC`, async () => {
      const srv = await listenSessions(() => newServer({ ca: clientStore, flags: REQUIRE_CERT }));
      try {
        const args = ['s_client', '-connect', `127.0.0.1:${srv.port}`, '-servername', 'server.test', '-CAfile', files.ca, version === 'TLSv1.3' ? '-tls1_3' : '-tls1_2', '-quiet'];
        if (who) args.push('-cert', files[`${who}Cert`], '-key', files[`${who}Key`]);
        const r = await openssl(args, 'ping\n');
        assert.doesNotMatch(r.out, /bad record mac/i, r.out);
        assert.match(r.out, new RegExp(`SSL alert number ${alert}\\b`), r.out);
        assert.equal(srv.sessions.length, 1);
        assert.equal(srv.sessions[0].done, false, 'the server session finished the handshake');
      } finally {
        await srv.close();
      }
    });

    test(`REQUIRE_CERT over ${version}, ${label}: Node's tls.connect fails with alert ${alert}`, async () => {
      const s = newServer({ ca: clientStore, flags: REQUIRE_CERT });
      const opts = { servername: 'server.test', ca: serverCa.pem, minVersion: version, maxVersion: version };
      if (who) Object.assign(opts, { cert: files[who].cert, key: files[who].key });
      const r = await serve(s, opts);
      assert.equal(served(r), false);
      assert.match(String(r.err?.message), new RegExp(`SSL alert number ${alert}\\b`), `${r.err?.code} ${r.err?.message}`);
      assert.doesNotMatch(String(r.err?.code), /BAD_RECORD_MAC|ECONNRESET/);
      assert.ok(r.state.error < 0, 'the engine reported no error');
      s.free();
    });
  }

  for (const version of ['TLSv1.3', 'TLSv1.2']) {
    test(`ALPN mismatch over ${version}: openssl s_client reads alert 120 (no_application_protocol)`, async () => {
      const srv = await listenSessions(() => newServer({ alpn: ['h2', 'http/1.1'] }));
      try {
        const r = await openssl(['s_client', '-connect', `127.0.0.1:${srv.port}`, '-servername', 'server.test', '-CAfile', files.ca, version === 'TLSv1.3' ? '-tls1_3' : '-tls1_2', '-alpn', 'spdy/3', '-quiet'], 'ping\n');
        assert.match(r.out, /SSL alert number 120\b/, r.out);
      } finally {
        await srv.close();
      }
    });
  }

  test('the engine\'s own client: tls_last_alert is 116 on the read after a TLS 1.3 handshake without a certificate, 48 for one from another CA, 120 at the handshake for an ALPN mismatch', () => {
    const store = engine.store([serverCa.der]);
    const bare = converse(engineClient(store, 'server.test'), newServer({ ca: clientStore, flags: REQUIRE_CERT }));
    assert.equal(bare.clientDone, true, 'the client finishes its side of a TLS 1.3 handshake first');
    assert.equal(bare.clientResult, FATAL_ALERT, `tls_read: ${bare.clientResult} ${engine.strerror(bare.clientResult)}`);
    assert.equal(bare.alert, ALERT.certificate_required);
    assert.ok(bare.serverResult < 0);
    const client = engineClient(store, 'server.test');
    const k = keyBytes(files.stranger.key);
    assert.equal(engine.with(files.stranger.der, (c) => engine.with(k, (kp) => engine.m._tls_client_cert(client.ptr, c, files.stranger.der.length, kp, k.length, 0, 0))), 0);
    const strange = converse(client, newServer({ ca: clientStore, flags: REQUIRE_CERT }));
    assert.equal(strange.clientResult, FATAL_ALERT, `tls_read: ${strange.clientResult} ${engine.strerror(strange.clientResult)}`);
    assert.equal(strange.alert, ALERT.unknown_ca);
    const alpn = converse(engineClient(store, 'server.test', ['spdy/3']), newServer({ alpn: ['h2'] }));
    assert.equal(alpn.clientDone, false);
    assert.equal(alpn.clientResult, FATAL_ALERT);
    assert.equal(alpn.alert, ALERT.no_application_protocol);
    const fine = converse(engineClient(store, 'server.test'), newServer({ ca: clientStore, flags: REQUEST_CERT }));
    assert.equal(fine.clientDone, true);
    assert.equal(fine.alert, -1, 'no alert from a server that only requests a certificate');
    engine.m._tls_ca_free(store);
  });
});

function captureHello(options) {
  return new Promise((resolve) => {
    const wire = new Duplex({
      read() {},
      write(chunk, _enc, cb) {
        cb();
        setImmediate(() => socket.destroy());
        resolve(Buffer.from(chunk));
      },
    });
    const socket = connect({ socket: wire, ...options });
    socket.on('error', () => {});
  });
}

function helloParts(record) {
  assert.equal(record[0], 22);
  const body = record.subarray(9, 9 + record.readUIntBE(6, 3));
  let at = 34;
  at += 1 + body[at];
  at += 2 + body.readUInt16BE(at);
  at += 1 + body[at];
  const head = body.subarray(0, at);
  const exts = [];
  for (let p = at + 2; p < body.length; ) {
    const n = body.readUInt16BE(p + 2);
    exts.push({ type: body.readUInt16BE(p), data: body.subarray(p + 4, p + 4 + n) });
    p += 4 + n;
  }
  return { head, exts };
}

function helloRecords({ head, exts }, split = 0) {
  const u16 = (n) => Buffer.of(n >> 8, n & 0xff);
  const extBytes = Buffer.concat(exts.map((e) => Buffer.concat([u16(e.type), u16(e.data.length), e.data])));
  const body = Buffer.concat([head, u16(extBytes.length), extBytes]);
  const msg = Buffer.concat([Buffer.of(1, body.length >> 16, (body.length >> 8) & 0xff, body.length & 0xff), body]);
  const record = (frag) => Buffer.concat([Buffer.of(22, 3, 1), u16(frag.length), frag]);
  return split ? Buffer.concat([record(msg.subarray(0, split)), record(msg.subarray(split))]) : record(msg);
}

const HRR_RANDOM = 'cf21ad74e59a6111be1d8c021e65b891c2a211167abb8c5e079e09e2c8a8339c';

const sniExt = (name) => {
  const n = Buffer.from(name);
  return { type: 0, data: Buffer.concat([Buffer.of((n.length + 3) >> 8, (n.length + 3) & 0xff, 0, n.length >> 8, n.length & 0xff), n]) };
};

describe('SELECT: the leaf and ALPN chosen after the ClientHello (homescoop#1766)', () => {
  let aLeaf;
  let bLeaf;
  let aCert;
  let bCert;

  before(() => {
    for (const name of ['_tls_server_select', '_tls_server_refuse', '_tls_client_alpn']) assert.equal(typeof engine.m[name], 'function', `no ${name}`);
    aCert = selfSigned('a.test');
    bCert = selfSigned('b.test', { type: 'rsa', modulusLength: 2048 });
    aLeaf = imported(aCert);
    bLeaf = imported(bCert);
  });

  after(() => {
    if (aLeaf) engine.m._tls_leaf_free(aLeaf);
    if (bLeaf) engine.m._tls_leaf_free(bLeaf);
  });

  const selectServer = (leaf = 0, opts = {}) => {
    const s = engine.server(leaf, { ...opts, flags: SELECT | (opts.flags ?? 0) });
    assert.ok(s, `tls_server_new SELECT: ${engine.strerror(engine.error)}`);
    return s;
  };

  for (const version of ['TLSv1.3', 'TLSv1.2']) {
    test(`over ${version}: tls_handshake returns 2 after the ClientHello, tls_sni and tls_client_alpn give the client's offer, and tls_server_select's leaf and ALPN are what the client gets`, async () => {
      for (const [servername, cert, offered, pick] of [['b.test', bCert, ['h2', 'http/1.1'], 'http/1.1'], ['a.test', aCert, ['h2', 'http/1.1'], 'h2'], ['a.test', aCert, ['h2'], '']]) {
        const s = selectServer();
        const seen = {};
        const r = await serve(s, {
          servername,
          ca: cert.pem,
          ALPNProtocols: offered,
          minVersion: version,
          maxVersion: version,
          onSelect(session) {
            seen.handshake = session.handshake();
            seen.sni = session.sni;
            seen.alpn = session.clientAlpn;
            seen.done = session.done;
            seen.result = session.select(seen.sni === 'a.test' ? aLeaf : bLeaf, pick);
          },
        });
        assert.deepEqual(seen, { handshake: 2, sni: servername, alpn: offered, done: false, result: 0 });
        assert.ok(served(r), `${servername} ${version}: ${r.err?.code} ${engine.strerror(r.state.error ?? 0)}`);
        assert.equal(r.authorized, true, 'the client verified the selected leaf');
        assert.equal(s.alpn, pick);
        assert.equal(r.alpn || '', pick);
        assert.equal(s.sni, servername);
        assert.deepEqual(s.clientAlpn, offered, 'tls_client_alpn after the handshake');
        assert.equal(s.version, version === 'TLSv1.3' ? 0x0304 : 0x0303);
        s.free();
      }
    });

    test(`over ${version}: tls_server_refuse sends unrecognized_name (112) and no_application_protocol (120), which the client reads`, async () => {
      for (const alert of [112, 120, 40]) {
        const s = selectServer();
        let errorAfter;
        const r = await serve(s, {
          servername: 'nobody.test',
          ca: aCert.pem,
          ALPNProtocols: ['h2'],
          minVersion: version,
          maxVersion: version,
          onSelect(session) {
            assert.equal(engine.with(Buffer.from('x'), (p) => engine.m._tls_client_new(0, p, 0, 0, 99)), 0);
            assert.equal(session.refuse(alert), 0);
            errorAfter = engine.error;
          },
        });
        assert.equal(errorAfter, BADARG, 'a successful tls_server_refuse leaves tls_last_error alone');
        assert.equal(r.ok, false);
        assert.match(String(r.err?.message), new RegExp(`SSL alert number ${alert}\\b`), `${r.err?.code} ${r.err?.message}`);
        assert.ok(s.handshake() < 0, 'a refused session stays refused');
        assert.equal(s.select(aLeaf), BADARG);
        assert.equal(s.refuse(alert), BADARG);
        s.free();
      }
    });
  }

  test('openssl s_client reads the refusal (112) and gets the selected leaf on TLS 1.3 and 1.2', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tls-engine-select-'));
    try {
      const caFile = join(dir, 'b.pem');
      writeFileSync(caFile, bCert.pem);
      for (const version of ['-tls1_3', '-tls1_2']) {
        for (const refuse of [true, false]) {
          const sessions = [];
          const srv = createServer((socket) => {
            socket.on('error', () => {});
            const s = selectServer();
            sessions.push(s);
            const { wire } = tunnel(s, (session) => (refuse ? session.refuse(112) : session.select(session.sni === 'b.test' ? bLeaf : aLeaf, 'http/1.1')));
            socket.pipe(wire);
            wire.pipe(socket);
          });
          await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
          const r = await openssl(['s_client', '-connect', `127.0.0.1:${srv.address().port}`, '-servername', 'b.test', '-CAfile', caFile, '-verify_return_error', '-alpn', 'h2,http/1.1', version], 'ping\n');
          await new Promise((resolve) => srv.close(resolve));
          if (refuse) assert.match(r.out, /SSL alert number 112\b/, r.out);
          else {
            assert.match(r.out, /subject=CN ?= ?b\.test/, r.out);
            assert.match(r.out, /ALPN protocol: http\/1\.1/, r.out);
            assert.match(r.out, /Verify return code: 0 \(ok\)/, r.out);
          }
          for (const s of sessions) s.free();
        }
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('the default leaf: tls_server_new\'s leaf serves when tls_server_select passes 0; no SNI and no ALPN offer read back empty', async () => {
    const s = selectServer(aLeaf);
    const seen = {};
    const r = await serve(s, {
      host: '127.0.0.1',
      ca: aCert.pem,
      anyName: true,
      onSelect(session) {
        seen.sni = session.sni;
        seen.alpn = session.clientAlpn;
        seen.result = session.select(0);
      },
    });
    assert.deepEqual(seen, { sni: '', alpn: [], result: 0 });
    assert.ok(served(r), `${r.err?.code}`);
    assert.equal(s.alpn, '');
    s.free();
  });

  test('tls_server_select refuses an ALPN the client did not offer, no leaf, a leaf without a chain, and a call before the ClientHello or after the selection; the session stays paused until a good one', async () => {
    const s = selectServer();
    assert.equal(s.select(aLeaf), BADARG, 'before the ClientHello');
    assert.equal(s.refuse(112), BADARG, 'refuse before the ClientHello');
    assert.equal(s.handshake(), 0, 'no ClientHello yet');
    const bare = engine.m._tls_leaf_new();
    const seen = [];
    const r = await serve(s, {
      servername: 'a.test',
      ca: aCert.pem,
      ALPNProtocols: ['h2'],
      onSelect(session) {
        seen.push(session.select(aLeaf, 'http/1.1'), session.select(aLeaf, 'h'), session.select(aLeaf, 'h2x'), session.select(0, 'h2'), session.select(bare, 'h2'));
        for (const alert of [0, 41, 116, 255, -1]) seen.push(session.refuse(alert));
        seen.push(session.handshake(), session.select(aLeaf, ''), session.select(aLeaf, 'h2'));
      },
    });
    engine.m._tls_leaf_free(bare);
    assert.deepEqual(seen, [BADARG, BADARG, BADARG, BADARG, BADARG, BADARG, BADARG, BADARG, BADARG, BADARG, 2, 0, BADARG]);
    assert.ok(served(r), `${r.err?.code}`);
    assert.equal(s.alpn, '', 'ALPN none selected: none agreed though the client offered h2');
    assert.equal(r.alpn || '', '');
    s.free();
  });

  test('tls_server_new with SELECT: no leaf is allowed, an ALPN list is TLS_BADARG, and SELECT combines with REQUIRE_CERT; the other sessions have no client ALPN and refuse select', async () => {
    const wire = wireAlpn(['h2']);
    assert.equal(engine.with(wire, (a) => engine.m._tls_server_new(aLeaf, a, wire.length, 0, SELECT)), 0);
    assert.equal(engine.error, BADARG);
    assert.equal(engine.m._tls_server_new(0, 0, 0, 0, 0), 0, 'no leaf without SELECT');
    const plain = engine.server(aLeaf, { alpn: ['h2'] });
    const p = await serve(plain, { servername: 'a.test', ca: aCert.pem, ALPNProtocols: ['h2', 'http/1.1'] });
    assert.ok(served(p));
    assert.deepEqual(plain.clientAlpn, []);
    assert.equal(plain.select(aLeaf), BADARG);
    assert.equal(plain.refuse(112), BADARG);
    plain.free();
    const good = clientCert();
    for (const [opts, ok] of [[{ cert: good.cert, key: good.key }, true], [{}, false]]) {
      const s = selectServer(0, { ca: clientStore, flags: REQUIRE_CERT });
      const r = await serve(s, { servername: 'a.test', ca: aCert.pem, ...opts, onSelect: (session) => session.select(aLeaf) });
      assert.equal(served(r), ok, `${r.err?.code}`);
      if (ok) assert.deepEqual(s.peers[0], Buffer.from(good.der));
      else assert.match(String(r.err?.message), /SSL alert number 116\b/);
      s.free();
    }
  });

  test('the ClientHello read by the engine: byte by byte and split across records it pauses once whole; malformed ones are refused with the alert Mbed TLS would send', async () => {
    const record = await captureHello({ servername: 'split.test', ALPNProtocols: ['h2', 'http/1.1'], minVersion: 'TLSv1.2' });
    const parts = helloParts(record);
    const s = selectServer();
    for (let i = 0; i < record.length - 1; i++) {
      s.feed(record.subarray(i, i + 1));
      assert.equal(s.handshake(), 0, `byte ${i}`);
    }
    s.feed(record.subarray(record.length - 1));
    assert.equal(s.handshake(), 2);
    assert.equal(s.read(), SELECT_PENDING, 'tls_read while paused');
    assert.equal(s.write(Buffer.from('x')), SELECT_PENDING, 'tls_write while paused');
    assert.equal(s.sni, 'split.test');
    assert.deepEqual(s.clientAlpn, ['h2', 'http/1.1']);
    assert.equal(s.take(), null, 'nothing sent while paused');
    s.free();
    const split = selectServer();
    split.feed(helloRecords(parts, 40));
    assert.equal(split.handshake(), 2, 'a ClientHello in two records');
    assert.equal(split.sni, 'split.test');
    split.free();
    const truncated = selectServer();
    truncated.feed(record.subarray(0, 60));
    assert.equal(truncated.handshake(), 0);
    engine.m._tls_feed_eof(truncated.ptr);
    assert.ok(truncated.handshake() < 0, 'a ClientHello cut short by EOF');
    assert.equal(truncated.read(), 'eof');
    truncated.free();
    const withoutSni = parts.exts.filter((e) => e.type !== 0);
    const alpnExt = (names) => {
      const list = wireAlpn(names);
      return { type: 16, data: Buffer.concat([Buffer.of(list.length >> 8, list.length & 0xff), list]) };
    };
    const bad = [
      ['an alert record', Buffer.of(21, 3, 3, 0, 2, 2, 40), 10],
      ['plaintext', Buffer.from('GET / HTTP/1.1\r\nHost: a.test\r\n\r\n'), 10],
      ['a ServerHello', Buffer.concat([record.subarray(0, 5), Buffer.of(2), record.subarray(6)]), 10],
      ['an empty record', Buffer.of(22, 3, 1, 0, 0), 10],
      ['SSL 2 framing', Buffer.concat([Buffer.of(22, 2), record.subarray(2)]), 70],
      ['a record over 16384 bytes', Buffer.of(22, 3, 1, 0x40, 0x01), 22],
      ['a session id of 33 bytes', helloRecords({ head: Buffer.concat([parts.head.subarray(0, 34), Buffer.of(33), Buffer.alloc(33), parts.head.subarray(35 + parts.head[34])]), exts: parts.exts }), 50],
      ['two SNI extensions', helloRecords({ head: parts.head, exts: [sniExt('a.test'), ...withoutSni, sniExt('b.test')] }), 47],
      ['two ALPN extensions', helloRecords({ head: parts.head, exts: [...parts.exts, alpnExt(['h2'])] }), 47],
      ['an empty ALPN name', helloRecords({ head: parts.head, exts: [...withoutSni.filter((e) => e.type !== 16), { type: 16, data: Buffer.of(0, 3, 2, 0x68, 0x32, 0) }] }), 50],
      ['an ALPN list longer than its extension', helloRecords({ head: parts.head, exts: [...withoutSni.filter((e) => e.type !== 16), { type: 16, data: Buffer.of(0, 9, 2, 0x68, 0x32) }] }), 50],
      ['an empty SNI host name', helloRecords({ head: parts.head, exts: [sniExt(''), ...withoutSni] }), 50],
      ['a 300-byte SNI host name', helloRecords({ head: parts.head, exts: [sniExt('a'.repeat(300)), ...withoutSni] }), 112],
    ];
    for (const [label, bytes, alert] of bad) {
      const b = selectServer();
      b.feed(bytes);
      const h = b.handshake();
      assert.ok(h < 0, `${label}: ${h}`);
      assert.deepEqual([...(b.take() ?? [])], [21, 3, 3, 0, 2, 2, alert], `${label}: the alert`);
      assert.equal(b.sni, '', `${label}: no SNI kept`);
      assert.deepEqual(b.clientAlpn, [], `${label}: no ALPN kept`);
      assert.equal(b.select(aLeaf), BADARG);
      b.free();
    }
    const ok = selectServer();
    ok.feed(helloRecords({ head: parts.head, exts: [sniExt('Mixed.Case.test'), ...withoutSni] }));
    assert.equal(ok.handshake(), 2, 'a rebuilt ClientHello parses');
    assert.equal(ok.sni, 'Mixed.Case.test');
    ok.free();
  });

  for (const ecdhCurve of ['brainpoolP256r1tls13:P-256', 'brainpoolP384r1tls13:P-384']) {
    test(`TLS 1.3 HelloRetryRequest (${ecdhCurve}): one pause for the first ClientHello, the second keeps the selection, and the handshake finishes with the selected leaf`, async () => {
      const options = { servername: 'a.test', ca: aCert.pem, ALPNProtocols: ['h2'], ecdhCurve, minVersion: 'TLSv1.3' };
      const probe = selectServer();
      probe.feed(await captureHello(options));
      assert.equal(probe.handshake(), 2);
      assert.equal(probe.select(aLeaf, 'h2'), 0);
      assert.equal(probe.handshake(), 0);
      const out = Buffer.from(probe.take() ?? []);
      assert.equal(out[0], 22);
      assert.equal(out[5], 2, 'a ServerHello');
      assert.equal(out.subarray(11, 43).toString('hex'), HRR_RANDOM, 'the ServerHello is a HelloRetryRequest');
      probe.free();
      const s = selectServer();
      let selects = 0;
      const r = await serve(s, {
        ...options,
        onSelect(session) {
          selects++;
          session.select(aLeaf, 'h2');
        },
      });
      assert.ok(served(r), `${r.err?.code} ${r.err?.message} ${engine.strerror(r.state.error ?? 0)}`);
      assert.equal(selects, 1);
      assert.equal(s.sni, 'a.test');
      assert.equal(s.alpn, 'h2');
      s.free();
    });
  }

  test('a selected leaf outlives its tls_leaf_free while the session holds it; 300 select cycles keep the heap where it was', async () => {
    const cycle = async () => {
      const r = engine.importLeaf([aCert.der], aCert.key.export({ type: 'pkcs8', format: 'der' }));
      const s = selectServer(r.leaf);
      const got = await serve(s, {
        servername: 'a.test',
        ca: aCert.pem,
        ALPNProtocols: ['h2'],
        onSelect(session) {
          engine.m._tls_leaf_free(r.leaf);
          session.select(aLeaf, 'h2');
        },
      });
      assert.ok(served(got));
      s.free();
    };
    for (let i = 0; i < 20; i++) await cycle();
    const heap = engine.m.HEAPU8.length;
    for (let i = 0; i < 300; i++) await cycle();
    assert.equal(engine.m.HEAPU8.length, heap, 'the heap grew');
  });
});

describe('tls_server_select2: the client CA and cert flags chosen with the leaf, for this handshake only (homescoop#2342)', () => {
  let caA;
  let caB;
  let storeA;
  let storeB;
  let aCert;
  let bCert;
  let aLeaf;
  let bLeaf;
  let fromA;
  let fromB;
  let serverOnlyB;

  before(() => {
    assert.equal(typeof engine.m._tls_server_select2, 'function', `${packageVersion} has no _tls_server_select2`);
    caA = makeCa('homescoop tls-engine select2 CA A');
    caB = makeCa('homescoop tls-engine select2 CA B');
    storeA = engine.store([caA.der]);
    storeB = engine.store([caB.der]);
    aCert = selfSigned('a.test');
    bCert = selfSigned('b.test', { type: 'rsa', modulusLength: 2048 });
    aLeaf = imported(aCert);
    bLeaf = imported(bCert);
    fromA = clientCert(caA, 'from-a.test');
    fromB = clientCert(caB, 'from-b.test');
    serverOnlyB = clientCert(caB, 'server-only-b.test', '1.3.6.1.5.5.7.3.1');
  });

  after(() => {
    for (const leaf of [aLeaf, bLeaf]) if (leaf) engine.m._tls_leaf_free(leaf);
    for (const store of [storeA, storeB]) if (store) engine.m._tls_ca_free(store);
  });

  const missing = (version) => (version === 'TLSv1.3' ? ALERT.certificate_required : ALERT.handshake_failure);

  const run = async ({ version = 'TLSv1.3', servername, who, ca = 0, flags = 0, pick, ...extra }) => {
    const s = engine.server(0, { ca, flags: SELECT | flags });
    assert.ok(s, `tls_server_new SELECT: ${engine.strerror(engine.error)}`);
    const seen = [];
    const r = await serve(s, {
      servername,
      ca: (servername === 'a.test' ? aCert : bCert).pem,
      minVersion: version,
      maxVersion: version,
      ...(who ? { cert: who.cert, key: who.key } : {}),
      ...extra,
      onSelect(session) {
        seen.push(pick(session));
      },
    });
    const out = { served: served(r), seen, verify: s.verify, peers: s.peers, message: String(r.err?.message ?? ''), code: r.err?.code, engineError: r.state.error };
    s.free();
    return out;
  };

  const accepted = (out, who, label) => {
    assert.deepEqual(out.seen, [0], `${label}: tls_server_select2`);
    assert.ok(out.served, `${label}: ${out.code} ${out.message} ${engine.strerror(out.engineError ?? 0)}`);
    if (who) {
      assert.equal(out.verify, 0, `${label}: tls_verify_result`);
      assert.equal(out.peers.length, 1, `${label}: the client's certificate`);
      assert.deepEqual(out.peers[0], Buffer.from(who.der), `${label}: tls_peer_der`);
    }
  };

  const refused = (out, alert, label) => {
    assert.deepEqual(out.seen, [0], `${label}: tls_server_select2`);
    assert.equal(out.served, false, `${label} was served`);
    assert.match(out.message, new RegExp(`SSL alert number ${alert}\\b`), `${label}: ${out.code} ${out.message}`);
    assert.ok(out.engineError < 0, `${label}: the engine reported no error`);
  };

  for (const version of ['TLSv1.3', 'TLSv1.2']) {
    test(`over ${version}: two contexts, A (CA A, REQUIRE_CERT) and B (CA B, REQUIRE_CERT), on a session made with CA A and REQUIRE_CERT: each checks a client certificate against its own CA and for client use`, async () => {
      const contexts = { 'a.test': [aLeaf, storeA, REQUIRE_CERT], 'b.test': [bLeaf, storeB, REQUIRE_CERT] };
      const pick = (session) => {
        const [leaf, ca, flags] = contexts[session.sni];
        return session.select2(leaf, '', ca, flags);
      };
      const base = { version, ca: storeA, flags: REQUIRE_CERT, pick };
      accepted(await run({ ...base, servername: 'a.test', who: fromA }), fromA, 'A, a certificate from CA A');
      refused(await run({ ...base, servername: 'a.test', who: fromB }), ALERT.unknown_ca, 'A, a certificate from CA B');
      accepted(await run({ ...base, servername: 'b.test', who: fromB }), fromB, 'B, a certificate from CA B');
      refused(await run({ ...base, servername: 'b.test', who: fromA }), ALERT.unknown_ca, 'B, a certificate from CA A (the session\'s own CA)');
      refused(await run({ ...base, servername: 'b.test' }), missing(version), 'B, no certificate');
      refused(await run({ ...base, servername: 'b.test', who: serverOnlyB }), ALERT.unsupported_certificate, 'B, a serverAuth-only certificate from CA B');
    });

    test(`over ${version}: contexts with other client-auth settings: A with none accepts a client without a certificate and asks for none, B with REQUEST_CERT on a session made with CA A passes without one, verifies CA B's and reports CA A's NOT_TRUSTED, and B with REQUIRE_CERT on a session made without a CA refuses a client without one and a serverAuth-only one from CA B`, async () => {
      const none = (session) => session.select2(aLeaf, '', 0, 0);
      const noneWithCa = (session) => session.select2(aLeaf, '', storeA, 0);
      const request = (session) => session.select2(bLeaf, '', storeB, REQUEST_CERT);
      const require = (session) => session.select2(bLeaf, '', storeB, REQUIRE_CERT);
      const strict = { version, ca: storeB, flags: REQUIRE_CERT };
      for (const [pick, label] of [[none, 'clientCa 0, flags 0'], [noneWithCa, 'CA A, flags 0']]) {
        const bare = await run({ ...strict, servername: 'a.test', pick });
        accepted(bare, null, `A (${label}) on a REQUIRE_CERT session, no certificate`);
        assert.equal(bare.peers.length, 0);
        const offered = await run({ ...strict, servername: 'a.test', who: fromB, pick });
        accepted(offered, null, `A (${label}), a client with a certificate`);
        assert.equal(offered.peers.length, 0, `A (${label}): no certificate asked for`);
      }
      const listener = { version, ca: storeA, flags: REQUIRE_CERT };
      const bare = await run({ ...listener, servername: 'b.test', pick: request });
      accepted(bare, null, 'B REQUEST_CERT, no certificate');
      assert.equal(bare.peers.length, 0);
      const untrusted = await run({ ...listener, servername: 'b.test', who: fromA, pick: request });
      assert.ok(untrusted.served, `B REQUEST_CERT leaves a certificate from CA A, the session's own CA, to the caller: ${untrusted.code}`);
      assert.equal(untrusted.verify, NOT_TRUSTED, `tls_verify_result ${untrusted.verify}: checked against CA B, not CA A`);
      assert.equal(untrusted.peers.length, 1);
      assert.deepEqual(untrusted.peers[0], Buffer.from(fromA.der));
      accepted(await run({ ...listener, servername: 'b.test', who: fromB, pick: request }), fromB, 'B REQUEST_CERT, a certificate from CA B');
      refused(await run({ version, servername: 'b.test', pick: require }), missing(version), 'B REQUIRE_CERT on a session made with flags 0, no certificate');
      accepted(await run({ version, servername: 'b.test', who: fromB, pick: require }), fromB, 'B REQUIRE_CERT on a session made with flags 0, a certificate from CA B');
      refused(await run({ version, servername: 'b.test', who: fromA, pick: require }), ALERT.unknown_ca, 'B REQUIRE_CERT on a session made with flags 0, a certificate from CA A');
      refused(await run({ version, servername: 'b.test', who: serverOnlyB, pick: require }), ALERT.unsupported_certificate, 'B REQUIRE_CERT on a session made with flags 0, a serverAuth-only certificate from CA B');
    });
  }

  test('refused with TLS_BADARG and nothing kept: flags 3, 4, 8, 16, 32 and -1, a cert flag with clientCa 0, and what tls_server_select refuses; the session stays paused until a good call', async () => {
    const bare = engine.m._tls_leaf_new();
    const early = engine.server(0, { flags: SELECT });
    assert.equal(early.select2(aLeaf, '', storeA, REQUIRE_CERT), BADARG, 'before the ClientHello');
    assert.equal(early.handshake(), 0, 'still waiting for the ClientHello');
    early.free();
    const errors = [];
    const out = await run({
      servername: 'b.test',
      who: fromB,
      ALPNProtocols: ['h2'],
      ca: storeA,
      flags: REQUIRE_CERT,
      pick(session) {
        const calls = [
          () => session.select2(bLeaf, '', storeB, 3),
          () => session.select2(bLeaf, '', storeB, SELECT),
          () => session.select2(bLeaf, '', storeB, 8),
          () => session.select2(bLeaf, '', storeB, 16),
          () => session.select2(bLeaf, '', storeB, 32),
          () => session.select2(bLeaf, '', storeB, -1),
          () => session.select2(bLeaf, '', storeB, SELECT | REQUIRE_CERT),
          () => session.select2(bLeaf, '', 0, REQUEST_CERT),
          () => session.select2(bLeaf, '', 0, REQUIRE_CERT),
          () => session.select2(0, '', 0, 0),
          () => session.select2(bLeaf, 'http/1.1', storeB, REQUIRE_CERT),
          () => session.select2(bLeaf, 'h', storeB, REQUIRE_CERT),
          () => session.select2(0, 'h2', storeB, REQUIRE_CERT),
          () => session.select2(bare, 'h2', storeB, REQUIRE_CERT),
        ];
        const results = calls.map((call) => {
          const ret = call();
          errors.push(engine.error);
          return ret;
        });
        results.push(session.handshake(), session.select2(bLeaf, 'h2', storeB, REQUIRE_CERT), session.select2(bLeaf, 'h2', storeB, REQUIRE_CERT), session.select(bLeaf, 'h2'), session.refuse(40));
        return results;
      },
    });
    engine.m._tls_leaf_free(bare);
    assert.deepEqual(out.seen, [[...Array(14).fill(BADARG), 2, 0, BADARG, BADARG, BADARG]]);
    assert.deepEqual(errors, Array(14).fill(BADARG), 'tls_last_error after each refused call');
    assert.ok(out.served, `the good call after the refused ones: ${out.code} ${out.message}`);
    assert.equal(out.verify, 0, 'checked against CA B, the good call\'s');
    assert.deepEqual(out.peers[0], Buffer.from(fromB.der));
  });

  test('for this handshake only: two sessions made with CA A and REQUIRE_CERT at once, one selecting CA B with tls_server_select2 and the other with tls_server_select, each keep their own CA', async () => {
    const sessions = [engine.server(0, { ca: storeA, flags: SELECT | REQUIRE_CERT }), engine.server(0, { ca: storeA, flags: SELECT | REQUIRE_CERT }), engine.server(0, { ca: storeA, flags: SELECT | REQUIRE_CERT })];
    const picks = [(session) => session.select2(bLeaf, '', storeB, REQUIRE_CERT), (session) => session.select(bLeaf), (session) => session.select(bLeaf)];
    const whos = [fromB, fromB, fromA];
    const results = await Promise.all(sessions.map((s, i) => serve(s, { servername: 'b.test', ca: bCert.pem, cert: whos[i].cert, key: whos[i].key, onSelect: picks[i] })));
    assert.ok(served(results[0]), `tls_server_select2 with CA B, a certificate from CA B: ${results[0].err?.code}`);
    assert.equal(sessions[0].verify, 0);
    assert.equal(served(results[1]), false, 'tls_server_select beside it, a certificate from CA B');
    assert.match(String(results[1].err?.message), new RegExp(`SSL alert number ${ALERT.unknown_ca}\\b`), `${results[1].err?.code} ${results[1].err?.message}`);
    assert.ok(served(results[2]), `tls_server_select beside it, a certificate from CA A: ${results[2].err?.code}`);
    assert.equal(sessions[2].verify, 0);
    for (const s of sessions) s.free();
    const later = await run({ servername: 'b.test', who: fromB, ca: storeA, flags: REQUIRE_CERT, pick: (session) => session.select(bLeaf) });
    assert.equal(later.served, false, 'a session made afterwards still checks against CA A');
  });

  for (const ecdhCurve of ['brainpoolP256r1tls13:P-256', 'brainpoolP384r1tls13:P-384']) {
    test(`TLS 1.3 HelloRetryRequest (${ecdhCurve}): one pause, and the second ClientHello's handshake checks against the selected CA`, async () => {
      const hrr = { ecdhCurve, ca: storeA, flags: REQUIRE_CERT, pick: (session) => session.select2(bLeaf, '', storeB, REQUIRE_CERT) };
      accepted(await run({ ...hrr, servername: 'b.test', who: fromB }), fromB, 'HRR, a certificate from CA B');
      refused(await run({ ...hrr, servername: 'b.test', who: fromA }), ALERT.unknown_ca, 'HRR, a certificate from CA A');
      refused(await run({ ...hrr, servername: 'b.test' }), ALERT.certificate_required, 'HRR, no certificate');
      const probe = engine.server(0, { ca: storeA, flags: SELECT | REQUIRE_CERT });
      probe.feed(await captureHello({ servername: 'b.test', ecdhCurve: hrr.ecdhCurve, minVersion: 'TLSv1.3' }));
      assert.equal(probe.handshake(), 2);
      assert.equal(probe.select2(bLeaf, '', storeB, REQUIRE_CERT), 0);
      assert.equal(probe.handshake(), 0);
      const out = Buffer.from(probe.take() ?? []);
      assert.equal(out.subarray(11, 43).toString('hex'), HRR_RANDOM, 'the ServerHello is a HelloRetryRequest');
      probe.free();
    });
  }

  test('over TLS 1.2, openssl s_client: the CertificateRequest names the selected CA, not the session\'s', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tls-engine-select2-'));
    const sessions = [];
    const srv = createServer((socket) => {
      socket.on('error', () => {});
      const s = engine.server(0, { ca: storeA, flags: SELECT | REQUIRE_CERT });
      sessions.push(s);
      const { wire } = tunnel(s, (session) => session.select2(bLeaf, '', storeB, REQUEST_CERT));
      socket.pipe(wire);
      wire.pipe(socket);
    });
    try {
      const caFile = join(dir, 'b.pem');
      writeFileSync(caFile, bCert.pem);
      await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
      const r = await openssl(['s_client', '-connect', `127.0.0.1:${srv.address().port}`, '-servername', 'b.test', '-CAfile', caFile, '-verify_return_error', '-tls1_2'], 'ping\n');
      assert.match(r.out, /Acceptable client certificate CA names\n[^\n]*CN ?= ?homescoop tls-engine select2 CA B\nClient Certificate Types/, r.out);
      assert.doesNotMatch(r.out, /select2 CA A/, r.out);
      assert.match(r.out, /Verify return code: 0 \(ok\)/, r.out);
    } finally {
      await new Promise((resolve) => srv.close(resolve));
      for (const s of sessions) s.free();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('the session holds its own reference on clientCa: a store freed right after tls_server_select2 still verifies, and 300 select2 cycles with the whole roots.der store keep the heap where it was', async () => {
    let fresh;
    const out = await run({
      servername: 'b.test',
      who: fromB,
      pick(session) {
        fresh = engine.store([caB.der]);
        const ret = session.select2(bLeaf, '', fresh, REQUIRE_CERT);
        engine.m._tls_ca_free(fresh);
        return ret;
      },
    });
    accepted(out, fromB, 'a store freed after the call');
    const hello = await captureHello({ servername: 'b.test', minVersion: 'TLSv1.2' });
    const cycle = () => {
      const s = engine.server(0, { ca: storeA, flags: SELECT | REQUIRE_CERT });
      s.feed(hello);
      assert.equal(s.handshake(), 2);
      const store = engine.store([caB.der]);
      assert.ok(engine.with(rootsDer, (p) => engine.m._tls_ca_add_bundle(store, p, rootsDer.length)) > 100);
      assert.equal(s.select2(bLeaf, '', store, 3), BADARG);
      assert.equal(s.select2(bLeaf, '', store, REQUIRE_CERT), 0);
      engine.m._tls_ca_free(store);
      assert.equal(s.handshake(), 0);
      assert.ok(s.take(), 'the server\'s first flight');
      s.free();
    };
    for (let i = 0; i < 20; i++) cycle();
    const heap = engine.m.HEAPU8.length;
    for (let i = 0; i < 300; i++) cycle();
    assert.equal(engine.m.HEAPU8.length, heap, 'the heap grew');
  });
});

describe('tls_server_select is unchanged: the client CA and cert flags stay tls_server_new\'s, whichever leaf is selected (homescoop#2342)', () => {
  let caA;
  let caB;
  let storeA;
  let aCert;
  let bCert;
  let aLeaf;
  let bLeaf;

  before(() => {
    caA = makeCa('homescoop tls-engine select CA A');
    caB = makeCa('homescoop tls-engine select CA B');
    storeA = engine.store([caA.der]);
    aCert = selfSigned('a.test');
    bCert = selfSigned('b.test');
    aLeaf = imported(aCert);
    bLeaf = imported(bCert);
  });

  after(() => {
    for (const leaf of [aLeaf, bLeaf]) if (leaf) engine.m._tls_leaf_free(leaf);
    if (storeA) engine.m._tls_ca_free(storeA);
  });

  for (const version of ['TLSv1.3', 'TLSv1.2']) {
    test(`over ${version}: a session made with CA A and REQUIRE_CERT that selects B's leaf checks against CA A; one made with flags 0 asks for nothing`, async () => {
      const fromA = clientCert(caA, 'from-a.test');
      const fromB = clientCert(caB, 'from-b.test');
      const missing = version === 'TLSv1.3' ? ALERT.certificate_required : ALERT.handshake_failure;
      for (const [ca, flags, who, ok, alert, label] of [
        [storeA, REQUIRE_CERT, fromA, true, 0, 'a certificate from CA A'],
        [storeA, REQUIRE_CERT, fromB, false, ALERT.unknown_ca, 'a certificate from CA B'],
        [storeA, REQUIRE_CERT, null, false, missing, 'no certificate'],
        [0, 0, fromB, true, 0, 'flags 0, a certificate from CA B'],
      ]) {
        const s = engine.server(0, { ca, flags: SELECT | flags });
        assert.ok(s, engine.strerror(engine.error));
        let result;
        const r = await serve(s, { servername: 'b.test', ca: bCert.pem, minVersion: version, maxVersion: version, ...(who ? { cert: who.cert, key: who.key } : {}), onSelect: (session) => (result = session.select(bLeaf)) });
        assert.equal(result, 0, label);
        assert.equal(served(r), ok, `${label}: ${r.err?.code} ${r.err?.message}`);
        if (!ok) assert.match(String(r.err?.message), new RegExp(`SSL alert number ${alert}\\b`), `${label}: ${r.err?.message}`);
        else if (flags) assert.deepEqual(s.peers[0], Buffer.from(who.der), label);
        else assert.equal(s.peers.length, 0, `${label}: no certificate asked for`);
        s.free();
      }
    });
  }
});

describe('tls_server_new: expired and chained client certificates, the client_ca reference, repeated REQUIRE_CERT handshakes, and the SNI and ALPN length limits (homescoop#1041)', () => {
  const DAY = 86400_000;
  const certFrom = (ca, cn, opts = {}) => {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-384' });
    const der = ca.issue(cn, publicKey.export({ type: 'spki', format: 'der' }), { eku: CLIENT_AUTH, ...opts });
    return { der, cert: pem(der), key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
  };
  const pinned = (version) => ({ servername: 'server.test', ca: ecLeaf.pem, minVersion: version, maxVersion: version });

  for (const version of ['TLSv1.3', 'TLSv1.2']) {
    test(`over ${version}: an expired client certificate finishes a REQUEST_CERT handshake with tls_verify_result EXPIRED and its DER in tls_peer_der, and fails a REQUIRE_CERT one with certificate_expired (45)`, async () => {
      const leaf = imported(ecLeaf);
      const expired = certFrom(clientCa, 'expired.test', { notBefore: new Date(Date.now() - 3 * DAY), notAfter: new Date(Date.now() - DAY) });
      const asked = engine.server(leaf, { ca: clientStore, flags: REQUEST_CERT });
      const a = await serve(asked, { ...pinned(version), cert: expired.cert, key: expired.key });
      assert.ok(served(a), `REQUEST_CERT: ${a.err?.code} ${engine.strerror(a.state.error ?? 0)}`);
      assert.equal(asked.verify, EXPIRED, `tls_verify_result 0x${asked.verify.toString(16)}`);
      assert.deepEqual(asked.peers, [Buffer.from(expired.der)]);
      asked.free();
      const required = engine.server(leaf, { ca: clientStore, flags: REQUIRE_CERT });
      const r = await serve(required, { ...pinned(version), cert: expired.cert, key: expired.key });
      assert.equal(served(r), false, 'REQUIRE_CERT served an expired certificate');
      assert.match(String(r.err?.code), /CERTIFICATE_EXPIRED/, `${r.err?.code} ${r.err?.message}`);
      assert.ok(r.state.error < 0);
      assert.equal(required.done, false);
      required.free();
      engine.m._tls_leaf_free(leaf);
    });

    test(`over ${version}: a client chain through an intermediate, with only the root in client_ca: REQUIRE_CERT takes leaf plus intermediate (tls_peer_der gives both) and refuses the leaf alone with unknown_ca (48)`, async () => {
      const leaf = imported(ecLeaf);
      const root = makeCa('homescoop tls-engine client root', { pathLen: 1 });
      const mid = makeCa('homescoop tls-engine client intermediate', { parent: root });
      const store = engine.store([root.der]);
      const chained = certFrom(mid, 'chained.test');
      const whole = engine.server(leaf, { ca: store, flags: REQUIRE_CERT });
      const w = await serve(whole, { ...pinned(version), cert: chained.cert + mid.pem, key: chained.key });
      assert.ok(served(w), `leaf plus intermediate: ${w.err?.code} ${engine.strerror(w.state.error ?? 0)}`);
      assert.equal(whole.verify, 0);
      assert.deepEqual(whole.peers, [Buffer.from(chained.der), Buffer.from(mid.der)]);
      whole.free();
      const alone = engine.server(leaf, { ca: store, flags: REQUIRE_CERT });
      const a = await serve(alone, { ...pinned(version), cert: chained.cert, key: chained.key });
      assert.equal(served(a), false, 'the leaf alone was served');
      assert.match(String(a.err?.code), /UNKNOWN_CA/, `${a.err?.code} ${a.err?.message}`);
      alone.free();
      engine.m._tls_ca_free(store);
      engine.m._tls_leaf_free(leaf);
    });
  }

  test('the session holds its own reference on client_ca: a store freed right after tls_server_new still verifies a REQUIRE_CERT client certificate and refuses one from another CA, on TLS 1.3 and 1.2', async () => {
    const leaf = imported(ecLeaf);
    const good = clientCert();
    const stranger = clientCert(makeCa('homescoop tls-engine freed-store stranger CA'), 'stranger.test');
    for (const version of ['TLSv1.3', 'TLSv1.2']) {
      for (const [label, client, ok] of [['a client_ca certificate', good, true], ['a certificate from another CA', stranger, false]]) {
        const store = engine.store([clientCa.der]);
        const s = engine.server(leaf, { ca: store, flags: REQUIRE_CERT });
        engine.m._tls_ca_free(store);
        const r = await serve(s, { ...pinned(version), cert: client.cert, key: client.key });
        assert.equal(served(r), ok, `${version}, ${label}: ${r.err?.code} ${engine.strerror(r.state.error ?? 0)}`);
        if (ok) assert.equal(s.verify, 0);
        s.free();
      }
    }
    engine.m._tls_leaf_free(leaf);
  });

  test('200 REQUIRE_CERT handshakes, an engine client with a client certificate against a tls_server_new session, leave the heap where it was', () => {
    const leaf = imported(ecLeaf);
    const store = engine.store([ecLeaf.der]);
    const good = clientCert();
    const k = keyBytes(good.key);
    const cycle = () => {
      const client = engineClient(store, 'server.test');
      assert.equal(engine.with(good.der, (c) => engine.with(k, (kp) => engine.m._tls_client_cert(client.ptr, c, good.der.length, kp, k.length, 0, 0))), 0);
      const got = converse(client, engine.server(leaf, { ca: clientStore, flags: REQUIRE_CERT }));
      assert.deepEqual(got, { clientDone: true, clientResult: 0, serverResult: 0, alert: -1, serverDone: true, serverVerify: 0 });
    };
    for (let i = 0; i < 20; i++) cycle();
    const heap = engine.m.HEAPU8.length;
    for (let i = 0; i < 200; i++) cycle();
    assert.equal(engine.m.HEAPU8.length, heap, 'the heap grew');
    engine.m._tls_ca_free(store);
    engine.m._tls_leaf_free(leaf);
  });

  for (const version of ['TLSv1.3', 'TLSv1.2']) {
    test(`over ${version}: a 255-byte SNI is served and tls_sni gives it; a ClientHello with a 256-byte one fails the handshake with Mbed TLS's illegal_parameter (47) and keeps no SNI`, async () => {
      const leaf = imported(ecLeaf);
      const label = 'a'.repeat(63);
      const longest = [label, label, label, label].join('.');
      assert.equal(longest.length, 255);
      const s = engine.server(leaf);
      const r = await serve(s, { ...pinned(version), servername: longest, anyName: true });
      assert.ok(served(r), `255 bytes: ${r.err?.code} ${engine.strerror(r.state.error ?? 0)}`);
      assert.equal(s.sni, longest);
      s.free();
      const parts = helloParts(await captureHello({ ...pinned(version), servername: 'sni.test' }));
      const others = parts.exts.filter((e) => e.type !== 0);
      for (const [name, refused] of [[longest, false], [`${longest}a`, true]]) {
        const fed = engine.server(leaf);
        fed.feed(helloRecords({ head: parts.head, exts: [sniExt(name), ...others] }));
        const h = fed.handshake();
        const out = fed.take();
        if (refused) {
          assert.ok(h < 0, `${name.length} bytes: ${h}`);
          assert.deepEqual([...out], [21, 3, 3, 0, 2, 2, 47], `${name.length} bytes: the alert`);
          assert.equal(fed.sni, '');
        } else {
          assert.equal(h, 0, `${name.length} bytes: ${h} ${engine.strerror(h)}`);
          assert.equal(out[0], 22, 'a ServerHello');
          assert.equal(fed.sni, name);
        }
        fed.free();
      }
      engine.m._tls_leaf_free(leaf);
    });
  }

  test('ALPN: a 255-byte wire list (one 254-byte name, or names of 127 and 126 bytes) makes a session that agrees a name with a client offering it; a 256-byte list (one 255-byte name, or two of 127) is TLS_BADARG', async () => {
    const leaf = imported(ecLeaf);
    for (const [names, agreed] of [[['p'.repeat(254)], 'p'.repeat(254)], [['a'.repeat(127), 'b'.repeat(126)], 'b'.repeat(126)]]) {
      assert.equal(wireAlpn(names).length, 255);
      const s = engine.server(leaf, { alpn: names });
      assert.ok(s, `a 255-byte list: ${engine.strerror(engine.error)}`);
      const r = await serve(s, { servername: 'server.test', ca: ecLeaf.pem, ALPNProtocols: [agreed, 'h2'] });
      assert.ok(served(r), `${r.err?.code}`);
      assert.equal(s.alpn, agreed);
      assert.equal(r.alpn, agreed);
      s.free();
    }
    for (const names of [['p'.repeat(255)], ['a'.repeat(127), 'b'.repeat(127)]]) {
      assert.equal(wireAlpn(names).length, 256);
      assert.equal(engine.server(leaf, { alpn: names }), null);
      assert.equal(engine.error, BADARG);
    }
    engine.m._tls_leaf_free(leaf);
  });
});
