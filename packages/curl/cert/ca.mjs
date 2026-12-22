import { createHash, X509Certificate } from 'node:crypto';
import { DECOY_CA } from './lib/decoy-ca.mjs';
import { runRows } from './lib/rows.mjs';

const KERNEL_CA = '/etc/ssl/certs/slicc-kernel-ca.pem';
const VARS = ['CURL_CA_BUNDLE', 'SSL_CERT_FILE', 'SSL_CERT_DIR'];

async function responder() {
  return { headers: [['Content-Type', 'text/plain']], body: 'ok\n' };
}

export default async function ca(ctx) {
  const { run, serve, assert } = ctx;
  await serve(responder);
  const cwd = '/root/ca';
  const seed = await run(['bash', '-c', [
    `mkdir -p ${cwd}/good.d ${cwd}/decoy.d ${cwd}/empty.d`,
    `cd ${cwd}`,
    'cat > decoy.pem',
    `cp ${KERNEL_CA} good.pem`,
    'cat decoy.pem good.pem > both.pem',
    'cp good.pem good.d/ca.pem',
    'cp decoy.pem decoy.d/ca.pem',
  ].join(' && ')], { cwd: '/root', stdin: DECOY_CA });
  assert.equal(seed.status, 0, seed.stderr);

  const https = (env, args = []) =>
    run(['env', ...VARS.flatMap((v) => ['-u', v]), ...Object.entries(env).map(([k, v]) => `${k}=${v}`), 'curl', '-sS', ...args, 'https://a.test/'], { cwd });
  const accepts = async (env, args) => {
    const r = await https(env, args);
    assert.equal(r.status, 0, `${JSON.stringify(env)} ${args ?? ''}: rc=${r.status} ${r.stderr}`);
    assert.equal(r.stdout, 'ok\n');
  };
  const refuses = async (env, args, status = 60) => {
    const r = await https(env, args);
    assert.equal(r.status, status, `${JSON.stringify(env)} ${args ?? ''}: rc=${r.status} ${r.stderr}`);
    assert.equal(r.stdout, '', 'nothing of the response is printed');
  };
  const BAD = { CURL_CA_BUNDLE: 'decoy.pem', SSL_CERT_FILE: 'decoy.pem' };

  await runRows(assert, 'ca', [
    ["the kernel's environment names its CA", async () => {
      const r = await run(['curl', '-sS', 'https://a.test/'], { cwd });
      assert.equal(r.stdout, 'ok\n', `rc=${r.status} ${r.stderr}`);
    }],
    ['with no CA named, nothing is trusted', () => refuses({})],
    ['SSL_CERT_FILE is used', async () => {
      await accepts({ SSL_CERT_FILE: 'good.pem' });
      await accepts({ SSL_CERT_FILE: 'both.pem' });
      await refuses({ SSL_CERT_FILE: 'decoy.pem' });
    }],
    ['CURL_CA_BUNDLE is used, ahead of SSL_CERT_FILE', async () => {
      await accepts({ CURL_CA_BUNDLE: 'good.pem' });
      await accepts({ CURL_CA_BUNDLE: 'good.pem', SSL_CERT_FILE: 'decoy.pem' });
      await refuses({ CURL_CA_BUNDLE: 'decoy.pem', SSL_CERT_FILE: 'good.pem' });
    }],
    ['SSL_CERT_DIR is used', async () => {
      await accepts({ SSL_CERT_DIR: 'good.d' });
      await refuses({ SSL_CERT_DIR: 'decoy.d' });
      await refuses({ SSL_CERT_DIR: 'empty.d' });
    }],
    ['a CA file that is missing is an error', async () => {
      await refuses({ SSL_CERT_FILE: 'none.pem' }, [], 77);
      await refuses({ CURL_CA_BUNDLE: 'none.pem' }, [], 77);
      await refuses({}, ['--cacert', 'none.pem'], 2);
    }],
    ['--cacert and --capath go ahead of the environment', async () => {
      await accepts(BAD, ['--cacert', 'good.pem']);
      await accepts(BAD, ['--cacert', 'both.pem']);
      await accepts(BAD, ['--capath', 'good.d']);
      await refuses({ CURL_CA_BUNDLE: 'good.pem' }, ['--cacert', 'decoy.pem']);
      await refuses({ CURL_CA_BUNDLE: 'good.pem' }, ['--capath', 'decoy.d']);
    }],
    ['-k takes any certificate', () => accepts(BAD, ['-k'])],
    ['TLS 1.2 and TLS 1.3 both verify', async () => {
      for (const v of [['--tls-max', '1.2'], ['--tlsv1.3']]) {
        await accepts({ SSL_CERT_FILE: 'good.pem' }, v);
        await refuses({ SSL_CERT_FILE: 'decoy.pem' }, v);
      }
    }],
    ['--pinnedpubkey takes the right key only', async () => {
      const certs = (await run(['curl', '-sS', '-o', '/dev/null', '-w', '%{certs}', 'https://a.test/'], { cwd })).stdout;
      const leaf = /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/.exec(certs);
      assert.ok(leaf, `-w %{certs} printed no certificate: ${certs.slice(0, 200)}`);
      const key = new X509Certificate(leaf[0]).publicKey.export({ type: 'spki', format: 'der' });
      const pin = createHash('sha256').update(key).digest('base64');
      await accepts({ SSL_CERT_FILE: 'good.pem' }, ['--pinnedpubkey', `sha256//${pin}`]);
      await refuses({ SSL_CERT_FILE: 'good.pem' }, ['--pinnedpubkey', `sha256//${createHash('sha256').update('other').digest('base64')}`], 90);
      await refuses({ SSL_CERT_FILE: 'decoy.pem' }, ['--pinnedpubkey', `sha256//${pin}`]);
    }],
  ]);
}
