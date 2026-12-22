import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { connect as tcp, createServer as tcpServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { connect, createServer } from 'node:tls';
import { pathToFileURL } from 'node:url';
import { makeCa, pem } from './x509.mjs';

const SCRATCH = 64 * 1024;
const DAY = 86400_000;
const MAX_1_2 = 16;
const MIN_1_3 = 32;
const BOTH = MAX_1_2 | MIN_1_3;
const KEYLOG = 8;
const CLIENT = { INSECURE: 1, NO_SNI: 2, CHAIN_ONLY: 4 };
const CLIENT_FLAGS = [0, CLIENT.INSECURE, CLIENT.NO_SNI, CLIENT.CHAIN_ONLY, CLIENT.INSECURE | CLIENT.NO_SNI, CLIENT.NO_SNI | CLIENT.CHAIN_ONLY];
const REQUEST_CERT = 1;
const REQUIRE_CERT = 2;
const SELECT = 4;
const PAUSED = 2;
const BADARG = -3;
const VERSION_RANGE = -0x10001;
const VERIFY_FAILED = -0x2700;
const BAD_CERTIFICATE = -0x7a00;
const FATAL_ALERT = -0x7780;
const BAD_PROTOCOL_VERSION = -0x6e80;
const HANDSHAKE_FAILURE = -0x6e00;
const ILLEGAL_PARAMETER = -0x6600;
const PROTOCOL_VERSION = 70;
const BADCERT = { EXPIRED: 0x01, CN_MISMATCH: 0x04, NOT_TRUSTED: 0x08, EXT_KEY_USAGE: 0x1000 };
const CLIENT_AUTH = '1.3.6.1.5.5.7.3.2';
const TLS12 = 'TLSv1.2';
const TLS13 = 'TLSv1.3';
const NUMBER = { [TLS12]: 0x0303, [TLS13]: 0x0304 };
const EITHER = [TLS12, TLS13];
const PINS = [[TLS12, MAX_1_2, 'TLS_MAX_1_2'], [TLS13, MIN_1_3, 'TLS_MIN_1_3']];
const SERVER_REFUSAL = {
  [TLS12]: [HANDSHAKE_FAILURE, /ALERT_HANDSHAKE_FAILURE/],
  [TLS13]: [BAD_PROTOCOL_VERSION, /ALERT_PROTOCOL_VERSION/],
};
const TLS12_BRAINPOOL = [0x001a, 0x001b, 0x001c];

let work;
let m;
let scratch;
let version;
let ca;
let stranger;
let trust;
let empty;
let leaf;
let serverId;

function packageDir() {
  if (process.env.TLS_ENGINE_PACKAGE) return resolve(process.env.TLS_ENGINE_PACKAGE);
  const tgz = resolve(process.env.TLS_ENGINE_TGZ || '.homescoop-out/package.tgz');
  work = mkdtempSync(join(tmpdir(), 'tls-engine-version-'));
  const r = spawnSync('tar', ['-xzf', tgz, '-C', work], { encoding: 'utf8' });
  assert.equal(r.status, 0, `tar -xzf ${tgz}: ${r.stderr}`);
  return join(work, 'package');
}

function withBytes(bytes, fn) {
  const ptr = m._malloc(bytes.length + 1);
  m.HEAPU8.set(bytes, ptr);
  m.HEAPU8[ptr + bytes.length] = 0;
  try {
    return fn(ptr);
  } finally {
    m._free(ptr);
  }
}

function strerror(code) {
  m._tls_strerror(code, scratch, 256);
  return new TextDecoder().decode(m.HEAPU8.subarray(scratch, m.HEAPU8.indexOf(0, scratch)));
}

function storeOf(...ders) {
  const store = m._tls_ca_new();
  for (const der of ders) assert.equal(withBytes(der, (p) => m._tls_ca_add_der(store, p, der.length)), 0);
  return store;
}

function identity(issuer, host, opts) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-384' });
  const der = issuer.issue(host, publicKey.export({ type: 'spki', format: 'der' }), opts);
  return { der, cert: pem(der) + issuer.pem, key: privateKey.export({ type: 'pkcs8', format: 'pem' }), keyDer: privateKey.export({ type: 'pkcs8', format: 'der' }) };
}

function clientPtr(flags, name = 'range.test', store = trust) {
  return withBytes(Buffer.from(name), (n) => m._tls_client_new_name(store, n, name.length, 0, 0, flags));
}

function clientSession(flags, name, store) {
  const s = clientPtr(flags, name, store);
  assert.ok(s, `${version}: no client session with flags ${flags}: ${strerror(m._tls_last_error())}`);
  return s;
}

function serverSession(flags, clientCa = 0, useLeaf = leaf) {
  const s = m._tls_server_new(useLeaf, 0, 0, clientCa, flags);
  assert.ok(s, `${version}: no server session with flags ${flags}: ${strerror(m._tls_last_error())}`);
  return s;
}

function takeOut(s) {
  const parts = [];
  while (m._tls_out_size(s) > 0) {
    const n = m._tls_out_take(s, scratch, SCRATCH);
    parts.push(Buffer.from(m.HEAPU8.slice(scratch, scratch + n)));
  }
  return Buffer.concat(parts);
}

function feed(s, bytes) {
  for (let at = 0; at < bytes.length; ) at += withBytes(bytes.subarray(at), (p) => m._tls_feed(s, p, bytes.length - at));
}

function drive(s, socket, { say, onSelect } = {}) {
  return new Promise((done) => {
    const state = { result: 0, got: '', selected: 0 };
    let finished = false;
    const finish = (result) => {
      if (finished) return;
      finished = true;
      state.result = result;
      state.version = m._tls_version(s);
      state.verify = m._tls_verify_result(s);
      state.mismatch = m._tls_name_mismatch(s);
      state.alert = m._tls_last_alert(s);
      socket.end();
      done(state);
    };
    const flush = () => {
      const out = takeOut(s);
      if (out.length && !socket.destroyed) socket.write(out);
    };
    let greeted = false;
    const pump = () => {
      while (!finished) {
        const h = m._tls_handshake(s);
        flush();
        if (h === PAUSED) {
          state.selected++;
          assert.equal(onSelect(s), 0, strerror(m._tls_last_error()));
          continue;
        }
        if (h < 0) return finish(h);
        if (h === 0) return;
        if (say && !greeted) {
          greeted = true;
          assert.equal(withBytes(Buffer.from(say), (p) => m._tls_write(s, p, say.length)), say.length);
          flush();
        }
        const n = m._tls_read(s, scratch, SCRATCH);
        flush();
        if (n === 0) return;
        if (n < 0) return finish(state.got ? 1 : n);
        state.got += Buffer.from(m.HEAPU8.slice(scratch, scratch + n)).toString();
        if (say) return finish(1);
        assert.equal(withBytes(Buffer.from(state.got), (p) => m._tls_write(s, p, state.got.length)), state.got.length);
        flush();
      }
    };
    socket.on('data', (d) => {
      if (finished) return;
      feed(s, d);
      pump();
    });
    const over = () => {
      if (finished) return;
      m._tls_feed_eof(s);
      pump();
      finish(m._tls_last_error());
    };
    socket.on('end', over);
    socket.on('error', over);
    if (say) pump();
  });
}

const range = ([low, high]) => ({ minVersion: low, maxVersion: high });

async function toNode(s, versions, { id = serverId, ...tls } = {}) {
  const seen = {};
  const server = createServer({ cert: id.cert, key: id.key, ...range(versions), ...tls }, (socket) => {
    seen.protocol = socket.getProtocol();
    seen.servername = socket.servername;
    socket.on('error', () => {});
    socket.pipe(socket);
  });
  const failed = new Promise((r) => server.on('tlsClientError', (err) => r(err.code ?? err.message)));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const state = await drive(s, tcp(server.address().port, '127.0.0.1'), { say: 'ping' });
    if (!seen.protocol) seen.error = await failed;
    return { ...state, seen };
  } finally {
    m._tls_session_free(s);
    server.close();
  }
}

async function fromNode(s, versions, { id, onSelect } = {}) {
  let engineSide;
  const server = tcpServer((socket) => {
    engineSide = drive(s, socket, { onSelect });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const seen = await new Promise((done) => {
      const socket = connect({ host: '127.0.0.1', port: server.address().port, servername: 'range.test', ca: ca.pem, ...(id ? { cert: id.cert, key: id.key } : {}), ...range(versions) });
      socket.on('secureConnect', () => socket.write('ping'));
      socket.on('data', (d) => {
        const r = { protocol: socket.getProtocol(), authorized: socket.authorized, echoed: d.toString() };
        socket.end();
        done(r);
      });
      socket.on('error', (err) => done({ error: err.code ?? err.message }));
      socket.on('close', () => done({ error: 'closed' }));
    });
    return { ...(await engineSide), seen };
  } finally {
    m._tls_session_free(s);
    server.close();
  }
}

const be16 = (b, at) => b.readUInt16BE(at);

function clientHello(flags) {
  const s = clientSession(flags);
  assert.equal(m._tls_handshake(s), 0);
  const record = takeOut(s);
  m._tls_session_free(s);
  let at = 5 + 4 + 2 + 32;
  at += 1 + record[at];
  const suites = [];
  for (let i = 0; i < be16(record, at); i += 2) suites.push(be16(record, at + 2 + i));
  at += 2 + be16(record, at);
  at += 1 + record[at];
  const extensions = new Map();
  for (at += 2; at < record.length; at += 4 + be16(record, at + 2)) extensions.set(be16(record, at), record.subarray(at + 4, at + 4 + be16(record, at + 2)));
  const list = extensions.get(43);
  const versions = [];
  for (let i = 1; list && i < list.length; i += 2) versions.push(be16(list, i));
  const groups = [];
  for (let i = 2; i < extensions.get(10).length; i += 2) groups.push(be16(extensions.get(10), i));
  return { suites, extensions, versions, groups };
}

const isTls13Suite = (suite) => suite >> 8 === 0x13;
const isSignal = (suite) => suite === 0x00ff;

before(async () => {
  const dir = packageDir();
  const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  console.log(`version-range: ${manifest.name}@${manifest.version} from ${dir}`);
  version = manifest.version;
  const { default: createTlsEngine } = await import(pathToFileURL(join(dir, 'dist/slicc-tls-engine.mjs')).href);
  m = await createTlsEngine({ wasmBinary: readFileSync(join(dir, 'dist/slicc-tls-engine.wasm')) });
  scratch = m._malloc(SCRATCH);
  ca = makeCa('homescoop tls-engine version CA');
  stranger = makeCa('homescoop tls-engine version stranger CA');
  trust = storeOf(ca.der);
  empty = storeOf();
  serverId = identity(ca, 'range.test');
  leaf = withBytes(Buffer.concat([serverId.der, ca.der]), (c) => withBytes(serverId.keyDer, (k) => m._tls_leaf_import(c, serverId.der.length + ca.der.length, k, serverId.keyDer.length, 0, 0)));
  assert.ok(leaf, strerror(m._tls_last_error()));
});

after(() => {
  if (work) rmSync(work, { recursive: true, force: true });
});

describe('a TLS version range for client and server sessions (homescoop#2697)', () => {
  test('tls_version_flags is there and gives the two bits, 16 and 32', () => {
    assert.equal(typeof m._tls_version_flags, 'function', `${version} has no _tls_version_flags`);
    assert.equal(m._tls_version_flags(), BOTH);
  });

  for (const [role, run, open] of [['client', toNode, clientSession], ['server', fromNode, serverSession]]) {
    test(`a ${role} session without the bits negotiates TLS 1.3 with a Node peer that speaks both, and either version with one that speaks only that`, async () => {
      for (const [versions, want] of [[EITHER, TLS13], [[TLS12, TLS12], TLS12], [[TLS13, TLS13], TLS13]]) {
        const r = await run(open(0), versions);
        assert.equal(r.result, 1, `${versions}: ${r.result} ${strerror(r.result)} ${JSON.stringify(r.seen)}`);
        assert.deepEqual([r.version, r.seen.protocol, r.got], [NUMBER[want], want, 'ping'], `${versions}`);
      }
    });

    for (const [want, pin, label] of PINS) {
      const other = want === TLS12 ? TLS13 : TLS12;
      test(`a ${role} session with ${label} negotiates ${want} with a Node peer that speaks both`, async () => {
        for (const versions of [EITHER, [want, want]]) {
          for (const flags of [pin, pin | KEYLOG]) {
            const r = await run(open(flags), versions);
            assert.equal(r.result, 1, `flags ${flags}, ${versions}: ${r.result} ${strerror(r.result)} ${JSON.stringify(r.seen)}`);
            assert.deepEqual([r.version, r.seen.protocol, r.got], [NUMBER[want], want, 'ping'], `flags ${flags}, ${versions}`);
          }
        }
      });

      test(`a ${role} session with ${label} fails the handshake with a Node peer that speaks only ${other}`, async () => {
        const r = await run(open(pin), [other, other]);
        assert.equal(r.got, '');
        if (role === 'client') {
          assert.match(String(r.seen.error), /UNSUPPORTED_PROTOCOL/);
          assert.equal(r.result, FATAL_ALERT, strerror(r.result));
          assert.equal(r.alert, PROTOCOL_VERSION);
          assert.equal(r.verify, -1, 'no certificate was taken');
        } else {
          const [result, alert] = SERVER_REFUSAL[want];
          assert.equal(r.result, result, strerror(r.result));
          assert.match(String(r.seen.error), alert);
        }
      });
    }
  }

  test('the ClientHello offers only the pinned version and its cipher suites, and both without a pin', () => {
    const open = clientHello(0);
    assert.deepEqual(open.versions, [0x0304, 0x0303]);
    const old = clientHello(MAX_1_2);
    assert.ok(!old.versions.includes(0x0304), `${old.versions}`);
    assert.ok(!old.extensions.has(51), 'no key_share');
    assert.deepEqual(old.suites, open.suites.filter((s) => !isTls13Suite(s)));
    const modern = clientHello(MIN_1_3);
    assert.deepEqual(modern.versions, [0x0304]);
    assert.deepEqual(modern.suites.filter((s) => !isSignal(s)), open.suites.filter(isTls13Suite));
    assert.deepEqual(old.groups, open.groups.filter((g) => g < 0x0100), 'the groups of TLS 1.2');
    assert.deepEqual(modern.groups, open.groups.filter((g) => !TLS12_BRAINPOOL.includes(g)), 'the groups of TLS 1.3');
    assert.deepEqual(modern.extensions.get(13), open.extensions.get(13), 'the same signature algorithms');
    for (const hello of [old, modern]) assert.deepEqual(hello.extensions.get(0), open.extensions.get(0), 'the same server_name');
  });

  test('a TLS_MIN_1_3 client refuses a TLS 1.2 ServerHello it never offered', () => {
    const s = clientSession(MIN_1_3);
    assert.equal(m._tls_handshake(s), 0);
    const sent = takeOut(s);
    const id = sent.subarray(5 + 4 + 2 + 32, 5 + 4 + 2 + 32 + 1 + sent[5 + 4 + 2 + 32]);
    const body = Buffer.concat([Buffer.of(3, 3), Buffer.alloc(32, 7), id, Buffer.of(0xc0, 0x2c, 0)]);
    const message = Buffer.concat([Buffer.of(2, 0, 0, body.length), body]);
    feed(s, Buffer.concat([Buffer.of(22, 3, 3, 0, message.length), message]));
    const h = m._tls_handshake(s);
    assert.equal(h, ILLEGAL_PARAMETER, strerror(h));
    assert.deepEqual([...takeOut(s)].slice(-2), [2, 47], 'a fatal illegal_parameter alert');
    m._tls_session_free(s);
  });

  test('both bits together are refused with TLS_VERSION_RANGE, on every kind of session and with every other flag', () => {
    const refused = (ptr, label) => {
      assert.equal(ptr, 0, `${label}: a session`);
      assert.equal(m._tls_last_error(), VERSION_RANGE, `${label}: ${strerror(m._tls_last_error())}`);
    };
    for (const keylog of [0, KEYLOG]) {
      for (const flags of CLIENT_FLAGS) {
        refused(clientPtr(BOTH | flags | keylog), `tls_client_new_name ${flags | keylog}`);
        refused(withBytes(Buffer.from('range.test'), (n) => m._tls_client_new(trust, n, 0, 0, BOTH | flags | keylog)), `tls_client_new ${flags | keylog}`);
      }
      for (const flags of [0, REQUEST_CERT, REQUIRE_CERT, SELECT, SELECT | REQUEST_CERT, SELECT | REQUIRE_CERT]) refused(m._tls_server_new(leaf, 0, 0, trust, BOTH | flags | keylog), `tls_server_new ${flags | keylog}`);
    }
    assert.equal(strerror(VERSION_RANGE), 'tls-engine - no TLS version is both at most 1.2 and at least 1.3 (TLS_VERSION_RANGE)');
  });

  test('the bits lift no other refusal: TLS_BADARG as without them', () => {
    for (const pin of [0, MAX_1_2, MIN_1_3, BOTH]) {
      for (const [flags, name, store] of [[CLIENT.CHAIN_ONLY | CLIENT.INSECURE], [64], [-1], [0, ''], [0, 'range.test', 0], [0, 'range\0.test']]) {
        assert.equal(clientPtr(pin | flags, name, store), 0, `client ${pin | flags} ${name} ${store}`);
        assert.equal(m._tls_last_error(), BADARG);
      }
      for (const [flags, clientCa, useLeaf] of [[REQUEST_CERT | REQUIRE_CERT, trust, leaf], [REQUIRE_CERT, 0, leaf], [64, trust, leaf], [-1, trust, leaf], [0, 0, 0]]) {
        assert.equal(m._tls_server_new(useLeaf, 0, 0, clientCa, pin | flags), 0, `server ${pin | flags}`);
        assert.equal(m._tls_last_error(), BADARG);
      }
    }
  });

  for (const [want, pin, label] of PINS) {
    test(`${label}: certificate and host name verification is what it is without the bit, for every client flag combination`, async () => {
      const cases = [
        ['a good leaf', serverId, 'range.test', trust, 0],
        ['a leaf for another host', identity(ca, 'other.test'), 'range.test', trust, BADCERT.CN_MISMATCH],
        ['an IP literal against a dNSName', identity(ca, '127.0.0.1', { san: 'dns' }), '127.0.0.1', trust, BADCERT.CN_MISMATCH],
        ['an IP literal against an iPAddress', identity(ca, '127.0.0.1'), '127.0.0.1', trust, 0],
        ['an untrusted CA', identity(stranger, 'range.test'), 'range.test', trust, BADCERT.NOT_TRUSTED],
        ['an empty store', serverId, 'range.test', empty, BADCERT.NOT_TRUSTED],
        ['an expired leaf', identity(ca, 'range.test', { notBefore: new Date(Date.now() - 3 * DAY), notAfter: new Date(Date.now() - DAY) }), 'range.test', trust, BADCERT.EXPIRED],
        ['a clientAuth-only leaf', identity(ca, 'range.test', { eku: CLIENT_AUTH }), 'range.test', trust, BADCERT.EXT_KEY_USAGE],
      ];
      for (const [what, id, name, store, bad] of cases) {
        for (const flags of CLIENT_FLAGS) {
          const at = `${what}, flags ${flags}`;
          const plain = await toNode(clientSession(flags, name, store), [want, want], { id });
          const pinned = await toNode(clientSession(flags | pin, name, store), EITHER, { id });
          const chainOnly = (flags & CLIENT.CHAIN_ONLY) !== 0;
          const flagged = chainOnly ? bad & ~BADCERT.CN_MISMATCH : bad;
          const passes = flagged === 0 || (flags & CLIENT.INSECURE) !== 0;
          assert.equal(pinned.result === 1, passes, `${at}: ${pinned.result} ${strerror(pinned.result)}`);
          if (!passes) assert.ok([VERIFY_FAILED, BAD_CERTIFICATE].includes(pinned.result), `${at}: ${strerror(pinned.result)}`);
          assert.equal(pinned.verify, flagged, `${at}: tls_verify_result ${pinned.verify}`);
          assert.equal(pinned.mismatch, bad & BADCERT.CN_MISMATCH ? 1 : 0, `${at}: tls_name_mismatch`);
          assert.equal(pinned.version, NUMBER[want], at);
          for (const field of ['result', 'verify', 'mismatch', 'alert', 'got']) assert.equal(pinned[field], plain[field], `${at}: ${field} differs from the same session without the bit`);
          assert.equal(pinned.seen.servername, plain.seen.servername, `${at}: SNI`);
        }
      }
    });

    test(`${label}: a server checks client certificates as it does without the bit`, async () => {
      const good = identity(ca, 'client.test', { eku: CLIENT_AUTH });
      const foreign = identity(stranger, 'client.test', { eku: CLIENT_AUTH });
      for (const [what, id, bad] of [['a good certificate', good, 0], ['an untrusted certificate', foreign, BADCERT.NOT_TRUSTED], ['no certificate', undefined, null]]) {
        for (const flags of [0, REQUEST_CERT, REQUIRE_CERT]) {
          const at = `${what}, flags ${flags}`;
          const plain = await fromNode(serverSession(flags, trust), [want, want], { id });
          const pinned = await fromNode(serverSession(flags | pin, trust), EITHER, { id });
          assert.equal(pinned.result === 1, flags !== REQUIRE_CERT || bad === 0, `${at}: ${pinned.result} ${strerror(pinned.result)}`);
          if (flags !== 0 && bad !== null) assert.equal(pinned.verify, bad, `${at}: tls_verify_result ${pinned.verify}`);
          assert.equal(pinned.version, NUMBER[want], at);
          for (const field of ['result', 'verify', 'got']) assert.equal(pinned[field], plain[field], `${at}: ${field} differs from the same session without the bit`);
        }
      }
    });

    test(`${label} with TLS_SERVER_SELECT: the session pauses once, then negotiates ${want} or refuses the client`, async () => {
      const onSelect = (s) => m._tls_server_select2(s, leaf, 0, 0, trust, REQUEST_CERT);
      const ok = await fromNode(serverSession(SELECT | pin, 0, 0), EITHER, { onSelect });
      assert.equal(ok.result, 1, strerror(ok.result));
      assert.deepEqual([ok.selected, ok.version, ok.seen.protocol, ok.seen.authorized], [1, NUMBER[want], want, true]);
      const other = want === TLS12 ? TLS13 : TLS12;
      const no = await fromNode(serverSession(SELECT | pin, 0, 0), [other, other], { onSelect });
      const [result, alert] = SERVER_REFUSAL[want];
      assert.equal(no.result, result, strerror(no.result));
      assert.match(String(no.seen.error), alert);
    });
  }
});
