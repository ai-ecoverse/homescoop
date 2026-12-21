import { generateKeyPairSync } from 'node:crypto';
import { makeCa, pem } from './lib/x509.mjs';

const LOOP = `import { createServer, connect } from 'node:tls';
import { readFileSync } from 'node:fs';
const cases = JSON.parse(process.argv[2]);
const options = { key: readFileSync('server-key.pem', 'utf8'), cert: readFileSync('server.pem', 'utf8'), ca: readFileSync('ca.pem', 'utf8'), requestCert: true, rejectUnauthorized: false };
const server = createServer(options, (socket) => {
  socket.on('error', () => {});
  socket.end('hello ' + (socket.authorized ? socket.getPeerCertificate().subject.CN : 'anonymous') + '\\n');
});
server.on('tlsClientError', () => {});
const attempt = (port, c) => new Promise((resolve) => {
  const o = { host: '127.0.0.1', port, servername: c.servername };
  if (c.ca) o.ca = [readFileSync(c.ca, 'utf8')];
  if (c.cert) Object.assign(o, { cert: readFileSync(c.cert, 'utf8'), key: readFileSync(c.key, 'utf8') });
  const timer = setTimeout(() => resolve({ event: 'timeout' }), 20000);
  const socket = connect(o);
  let data = '';
  socket.on('secureConnect', () => {
    const seen = { authorized: socket.authorized, protocol: socket.getProtocol(), peer: socket.getPeerCertificate().subject?.CN };
    socket.on('data', (d) => (data += d));
    socket.on('end', () => {
      clearTimeout(timer);
      resolve({ event: 'secureConnect', ...seen, data });
    });
  });
  socket.on('error', (err) => {
    clearTimeout(timer);
    resolve({ event: 'error', code: err.code ?? null, message: String(err.message) });
  });
});
server.listen(0, '127.0.0.1', async () => {
  const port = server.address().port;
  const out = [];
  for (const c of cases) out.push(await attempt(port, c));
  console.log(JSON.stringify(out));
  server.close();
  process.exit(0);
});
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
  const { run, write, assert } = ctx;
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
  for (const [file, text] of [['ca.pem', ca.pem], ['decoy.pem', decoy.pem], ['server.pem', pem(server.der) + ca.pem], ['server-key.pem', server.key], ['client.pem', pem(client.der)], ['client-key.pem', client.key], ['loop.mjs', LOOP], ['serve.mjs', SERVE]]) {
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

  const cases = [
    ['the test CA as ca', { servername: 'kernel.test', ca: 'ca.pem' }],
    ['the bundled roots.der', { servername: 'kernel.test' }],
    ['another CA', { servername: 'kernel.test', ca: 'decoy.pem' }],
    ['a name the leaf lacks', { servername: 'other.test', ca: 'ca.pem' }],
    ['a client certificate', { servername: 'kernel.test', ca: 'ca.pem', cert: 'client.pem', key: 'client-key.pem' }],
  ];
  const looped = await ok(['node', 'loop.mjs', JSON.stringify(cases.map(([, c]) => c))]);
  const got = JSON.parse(looped.stdout.trim().split('\n').at(-1));
  assert.equal(got.length, cases.length, looped.stdout);
  const [trusted, bundled, other, misnamed, mutual] = got;
  for (const [label, r] of [['the test CA', trusted], ['a client certificate', mutual]]) {
    assert.equal(r.event, 'secureConnect', `${label}: ${JSON.stringify(r)}`);
    assert.equal(r.authorized, true, `${label}: ${JSON.stringify(r)}`);
    assert.ok(['TLSv1.3', 'TLSv1.2'].includes(r.protocol), `${label}: ${JSON.stringify(r)}`);
    assert.equal(r.peer, 'kernel.test', label);
  }
  assert.equal(trusted.data, 'hello anonymous\n');
  assert.equal(mutual.data, 'hello client.test\n', 'the server saw the client certificate');
  for (const [label, r] of [['the bundled roots.der, which does not hold the test CA', bundled], ['another CA', other]]) {
    assert.equal(r.event, 'error', `${label}: ${JSON.stringify(r)}`);
    assert.equal(r.code, 'SELF_SIGNED_CERT_IN_CHAIN', `${label}: ${JSON.stringify(r)}`);
  }
  assert.equal(misnamed.event, 'error', JSON.stringify(misnamed));
  assert.equal(misnamed.code, 'ERR_TLS_CERT_ALTNAME_INVALID', JSON.stringify(misnamed));
  console.log('kernel-tls: node tls.createServer with curl (TLS 1.3 and 1.2, mutual TLS, an untrusted CA), and node tls.connect to it on the loopback (verified with the test CA and with a client certificate, refused by the bundled roots.der, another CA and another name)');
}
