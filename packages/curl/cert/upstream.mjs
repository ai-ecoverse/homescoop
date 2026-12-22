import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { runRows } from './lib/rows.mjs';

const TEXT = `${'hello '.repeat(2000)}end\n`;
const GZIP = gzipSync(TEXT).toString('base64');

async function responder(req) {
  const u = new URL(req.url);
  const auth = (req.headers.find(([k]) => k.toLowerCase() === 'authorization') || [])[1];
  if (u.pathname.startsWith('/digest/')) {
    if (auth) return { body: `${auth}\n` };
    const asks = u.pathname.slice('/digest/'.length).split(',');
    return {
      status: 401,
      statusText: 'Unauthorized',
      headers: asks.map((a) => ['WWW-Authenticate', `Digest realm="cert", nonce="n0nce", qop="auth", algorithm=${a}`]),
      body: 'no\n',
    };
  }
  if (u.pathname === '/gzip') {
    const all = Uint8Array.from(atob(u.searchParams.get('b')), (c) => c.charCodeAt(0));
    const cut = Number(u.searchParams.get('cut'));
    return { headers: [['Content-Encoding', 'gzip']], body: all.slice(0, all.length - cut) };
  }
  return { headers: [['Content-Type', 'text/plain']], body: 'ok\n' };
}

const digest = (algorithm, s) => createHash(algorithm).update(s).digest('hex');

export default async function upstream(ctx) {
  const { run, serve, assert } = ctx;
  await serve(responder);
  const cwd = '/root/upstream';
  const mk = await run(['mkdir', '-p', cwd], { cwd: '/root' });
  assert.equal(mk.status, 0, mk.stderr);
  const curl = (...args) => run(['curl', '-sS', ...args], { cwd });

  const answers = async (name, algorithm) => {
    const r = await curl('--digest', '-u', 'user:pw', `http://a.test/digest/${name}`);
    assert.equal(r.status, 0, `rc=${r.status}: ${r.stderr}`);
    const f = Object.fromEntries([...r.stdout.matchAll(/(\w+)=(?:"([^"]*)"|([^",\s]+))/g)].map((m) => [m[1], m[2] ?? m[3]]));
    assert.equal(f.algorithm, name, r.stdout);
    const ha1 = digest(algorithm, 'user:cert:pw');
    const ha2 = digest(algorithm, `GET:/digest/${name}`);
    assert.equal(f.response, digest(algorithm, `${ha1}:n0nce:${f.nc}:${f.cnonce}:auth:${ha2}`), `${name}: ${r.stdout}`);
  };
  const gunzip = (cut) => curl('--compressed', '-o', `gz-${cut}`, `http://a.test/gzip?cut=${cut}&b=${encodeURIComponent(GZIP)}`);

  await runRows(assert, 'upstream', [
    ['--digest answers MD5', () => answers('MD5', 'md5')],
    ['--digest answers SHA-256', () => answers('SHA-256', 'sha256')],
    ['--digest leaves SHA-512-256 unanswered, since curl 8.24 has no SHA-512/256 of its own and Mbed TLS has none', async () => {
      const r = await curl('--digest', '-u', 'user:pw', '-w', '%{http_code}', 'http://a.test/digest/SHA-512-256');
      assert.equal(r.stdout, 'no\n401', `curl got ${JSON.stringify(r.stdout.slice(0, 80))}`);
    }],
    ['--compressed takes a whole gzip body', async () => {
      const r = await gunzip(0);
      assert.equal(r.status, 0, `rc=${r.status}: ${r.stderr}`);
      assert.equal((await run(['cat', 'gz-0'], { cwd })).stdout, TEXT);
    }],
    ['--compressed fails on a gzip body that is cut off', async () => {
      const r = await gunzip(12);
      assert.equal(r.status, 61, `rc=${r.status}, not 61: ${r.stderr}`);
    }],
    ['--no-clobber numbers a second file before its extension', async () => {
      for (const want of ['page.txt', 'page-1.txt page.txt', 'page-1.txt page-2.txt page.txt']) {
        const r = await curl('--no-clobber', '-o', 'page.txt', 'http://a.test/');
        assert.equal(r.status, 0, `rc=${r.status}: ${r.stderr}`);
        const got = (await run(['bash', '-c', 'echo page*'], { cwd })).stdout.trim();
        assert.equal(got, want, `the files are ${got}`);
      }
    }],
  ]);
}
