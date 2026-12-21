import { generateKeyPairSync } from 'node:crypto';
import { makeCa, pem } from './lib/x509.mjs';

const u16 = (n) => Buffer.of(n >> 8, n & 0xff);
const u24 = (n) => Buffer.of(n >> 16, (n >> 8) & 0xff, n & 0xff);
const vec = (width, bytes) => Buffer.concat([[Buffer.of(bytes.length), u16(bytes.length), u24(bytes.length)][width - 1], bytes]);
const message = (type, body) => Buffer.concat([Buffer.of(type), u24(body.length), body]);

function flight(ders) {
  const renegotiation = Buffer.concat([u16(0xff01), vec(2, Buffer.of(0))]);
  const serverHello = message(2, Buffer.concat([u16(0x0303), Buffer.alloc(32, 0x5a), vec(1, Buffer.alloc(0)), u16(0xc02b), Buffer.of(0), vec(2, renegotiation)]));
  const certificate = message(11, vec(3, Buffer.concat(ders.map((d) => vec(3, Buffer.from(d))))));
  const body = Buffer.concat([serverHello, certificate, message(14, Buffer.alloc(0))]);
  return Buffer.concat([Buffer.of(22, 3, 3), u16(body.length), body]);
}

const recordedPeer = (bytes) => `({ tcp }) => {
  if (tcp.length < 5 || tcp.length < 5 + ((tcp[3] << 8) | tcp[4])) return null;
  const hex = '${bytes.toString('hex')}';
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return out;
}`;

const CONNECT = `import { connect } from 'node:tls';
import { readFileSync } from 'node:fs';
const [host, servername, caFile] = process.argv.slice(2);
const socket = connect({ host, port: 443, servername, ...(caFile ? { ca: [readFileSync(caFile, 'utf8')] } : {}) });
socket.on('secureConnect', () => {
  console.log(JSON.stringify({ event: 'secureConnect', authorized: socket.authorized }));
  socket.destroy();
});
socket.on('error', (err) => console.log(JSON.stringify({ event: 'error', code: err.code ?? null, message: String(err.message) })));
`;

const SERVE = `import { createServer } from 'node:tls';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
const [mode, ...curl] = process.argv.slice(2);
const options = { key: readFileSync('server-key.pem', 'utf8'), cert: readFileSync('server.pem', 'utf8') };
if (mode === 'mtls') Object.assign(options, { ca: readFileSync('ca.pem', 'utf8'), requestCert: true, rejectUnauthorized: true });
const server = createServer(options, (socket) => {
  socket.on('error', () => {});
  socket.once('data', () => {
    const body = 'hello ' + (socket.getPeerCertificate()?.subject?.CN ?? 'anonymous') + '\\n';
    socket.end('HTTP/1.1 200 OK\\r\\nContent-Type: text/plain\\r\\nContent-Length: ' + body.length + '\\r\\nConnection: close\\r\\n\\r\\n' + body);
  });
});
server.on('tlsClientError', () => {});
server.listen(0, '127.0.0.1', () => {
  const port = server.address().port;
  const args = ['-sS', '-v', '--noproxy', '*', '--cacert', 'ca.pem', '--resolve', 'kernel.test:' + port + ':127.0.0.1', ...curl, 'https://kernel.test:' + port + '/'];
  execFile('curl', args, { encoding: 'utf8' }, (err, stdout, stderr) => {
    console.log(JSON.stringify({ status: err ? (typeof err.code === 'number' ? err.code : -1) : 0, stdout, stderr }));
    server.close();
  });
});
`;

export default async function (ctx) {
  const { run, write, assert, uplink } = ctx;
  const cwd = '/home/tls';
  const ok = async (argv) => {
    const r = await run(argv, { cwd });
    assert.equal(r.status, 0, `${argv.join(' ')}: rc=${r.status} stdout=${r.stdout} stderr=${r.stderr}`);
    return r;
  };
  assert.equal((await run(['mkdir', '-p', cwd])).status, 0);

  const ca = makeCa('homescoop tls-engine kernel CA');
  const decoy = makeCa('homescoop tls-engine kernel decoy CA');
  const issue = (issuer, host, eku) => {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-384' });
    return { der: issuer.issue(host, publicKey.export({ type: 'spki', format: 'der' }), { eku }), key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
  };
  const server = issue(ca, 'kernel.test');
  const client = issue(ca, 'client.test', '1.3.6.1.5.5.7.3.2');
  const recorded = issue(ca, 'chain.tail1234.ts.net');
  for (const [file, text] of [['ca.pem', ca.pem], ['decoy.pem', decoy.pem], ['server.pem', pem(server.der) + ca.pem], ['server-key.pem', server.key], ['client.pem', pem(client.der)], ['client-key.pem', client.key], ['connect.mjs', CONNECT], ['serve.mjs', SERVE]]) {
    await write(`${cwd}/${file}`, text);
  }

  const served = async (mode, ...curl) => {
    const r = await ok(['node', 'serve.mjs', mode, ...curl]);
    return JSON.parse(r.stdout.trim().split('\n').at(-1));
  };
  for (const [name, pin] of [['TLSv1.3', ['--tlsv1.3']], ['TLSv1.2', ['--tlsv1.2', '--tls-max', '1.2']]]) {
    const plain = await served('plain', ...pin);
    assert.equal(plain.status, 0, `${name}: curl to node's tls.createServer: ${plain.stderr}`);
    assert.equal(plain.stdout, 'hello anonymous\n', `${name}: body`);
    assert.match(plain.stderr, new RegExp(`mbedTLS: ${name.replace('.', '\\.')} Handshake complete`), `${name}: version`);
    assert.match(plain.stderr, /subject name\s*: CN=kernel\.test/, `${name}: the program's leaf`);
    assert.match(plain.stderr, /issuer name\s*: O=homescoop, CN=homescoop tls-engine kernel CA/, `${name}: the program's chain`);
    const mutual = await served('mtls', ...pin, '--cert', 'client.pem', '--key', 'client-key.pem');
    assert.equal(mutual.status, 0, `${name}: mutual TLS: ${mutual.stderr}`);
    assert.equal(mutual.stdout, 'hello client.test\n', `${name}: the server saw the client certificate`);
    const bare = await served('mtls', ...pin);
    assert.notEqual(bare.status, 0, `${name}: a server requiring a client certificate served curl without one`);
    assert.equal(bare.stdout, '');
    const untrusted = await served('plain', ...pin, '--cacert', 'decoy.pem');
    assert.equal(untrusted.status, 60, `${name}: curl trusting another CA: rc=${untrusted.status} ${untrusted.stderr}`);
  }

  await uplink({
    names: { 'chain.tail1234.ts.net': ['100.64.1.7'] },
    peers: { '100.64.1.7:443': { tcp: recordedPeer(flight([recorded.der, ca.der])) } },
  });
  const connect = async (servername, caFile) => {
    const r = await ok(['node', 'connect.mjs', 'chain.tail1234.ts.net', servername, ...(caFile ? [caFile] : [])]);
    const got = JSON.parse(r.stdout.trim().split('\n').at(-1));
    return { ...got, text: `${got.code} ${got.message}` };
  };
  const trusted = await connect('chain.tail1234.ts.net', 'ca.pem');
  assert.equal(trusted.event, 'error', JSON.stringify(trusted));
  assert.match(trusted.text, /ERR_SSL_HANDSHAKE_FAILURE/, `the chain verifies, so only the message after it fails: ${trusted.text}`);
  assert.match(trusted.text, /unexpected message/i, trusted.text);
  assert.doesNotMatch(trusted.text, /UNABLE_TO|CERT_|ALTNAME|INVALID_PURPOSE/, trusted.text);
  for (const [label, servername, caFile, code] of [
    ['the bundled roots.der, which does not hold the test CA', 'chain.tail1234.ts.net', undefined, /UNABLE_TO_GET_ISSUER_CERT_LOCALLY/],
    ['another CA', 'chain.tail1234.ts.net', 'decoy.pem', /UNABLE_TO_GET_ISSUER_CERT_LOCALLY/],
    ['a name the leaf lacks', 'other.tail1234.ts.net', 'ca.pem', /ERR_TLS_CERT_ALTNAME_INVALID/],
  ]) {
    const r = await connect(servername, caFile);
    assert.equal(r.event, 'error', `${label}: ${JSON.stringify(r)}`);
    assert.match(r.text, code, `${label}: ${r.text}`);
  }
  const log = await ctx.uplinkLog();
  const dialled = log.dialled.filter((d) => d.host === '100.64.1.7' && d.port === 443);
  assert.equal(dialled.length, 4, JSON.stringify(log.dialled));
  assert.ok(log.requests.filter((q) => q.peer === '100.64.1.7:443').every((q) => q.bytes > 5), JSON.stringify(log.requests));
  console.log('kernel-tls: node tls.createServer with curl (TLS 1.3 and 1.2, mutual TLS, an untrusted CA), and node tls.connect through the uplink to a recorded chain (verified with the test CA, refused by roots.der, another CA and another name)');
}
