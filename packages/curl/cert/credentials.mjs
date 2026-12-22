import { rawPeer, runRows } from './lib/rows.mjs';

const AT = '100.64.1.2';
const PROXY = '100.64.1.9';

async function responder(req) {
  const u = new URL(req.url);
  const h = Object.fromEntries(req.headers.map(([k, v]) => [k.toLowerCase(), v]));
  globalThis.certSeen ??= [];
  if (u.pathname === '/seen') {
    const body = JSON.stringify(globalThis.certSeen);
    globalThis.certSeen = [];
    return { headers: [['Content-Type', 'application/json']], body };
  }
  globalThis.certSeen.push({
    url: `${u.origin}${u.pathname}`,
    authorization: h.authorization ?? null,
    cookie: h.cookie ?? null,
    proxyAuthorization: h['proxy-authorization'] ?? null,
  });
  const to = u.searchParams.get('to');
  if (to) return { status: 302, statusText: 'Found', headers: [['Location', to]], body: '' };
  return { headers: [['Content-Type', 'text/plain']], body: 'ok\n' };
}

const text = (headers, body) => `HTTP/1.1 200 OK\r\n${headers.map((h) => `${h}\r\n`).join('')}Content-Length: ${body.length}\r\nConnection: close\r\n\r\n${body}`;
const PEERS = {
  [`${AT}:8001`]: {
    tcp: `({ tcp }) => {
      const t = new TextDecoder().decode(tcp);
      if (!t.includes('\\r\\n\\r\\n')) return null;
      return t.startsWith('GET /start')
        ? 'HTTP/1.1 302 Found\\r\\nLocation: /next\\r\\nContent-Length: 0\\r\\nConnection: close\\r\\n\\r\\n'
        : 'HTTP/1.1 200 OK\\r\\nContent-Length: 0\\r\\nConnection: close\\r\\n\\r\\n';
    }`,
  },
  [`${AT}:8002`]: rawPeer(`HTTP/1.1 103 Early Hints\r\nSet-Cookie: early=1; path=/\r\n\r\n${text(['Set-Cookie: final=1; path=/'], 'ok\n')}`),
  [`${PROXY}:3128`]: { http: { status: 401, headers: [['WWW-Authenticate', 'Basic realm="here"']] } },
  [`${PROXY}:3129`]: { http: { status: 407, headers: [['Proxy-Authenticate', 'Basic realm="here"']] } },
  [`${PROXY}:3130`]: rawPeer(text(['Set-Cookie: plain=1; path=/', 'Set-Cookie: safe=1; path=/; secure'], 'ok\n')),
};

export default async function credentials(ctx) {
  const { run, serve, uplink, uplinkLog, assert } = ctx;
  await serve(responder);
  await uplink({ names: {}, peers: PEERS });
  const cwd = '/root/credentials';
  const mk = await run(['mkdir', '-p', cwd], { cwd: '/root' });
  assert.equal(mk.status, 0, mk.stderr);
  const curl = (...args) => run(['curl', '-sS', ...args], { cwd });
  const seen = async () => JSON.parse((await curl('http://log.test/seen')).stdout);
  const ok = async (...args) => {
    const r = await curl(...args);
    assert.equal(r.status, 0, `curl ${args.join(' ')}: rc=${r.status} ${r.stderr}`);
    return r.stdout;
  };
  const requestsTo = async (peer, fn) => {
    const before = (await uplinkLog()).requests.length;
    const r = await fn();
    return { r, heads: (await uplinkLog()).requests.slice(before).filter((q) => q.peer === peer).map((q) => q.head) };
  };
  const cookies = async (jar) => (await run(['cat', jar], { cwd })).stdout.split('\n').map((l) => l.split('\t')[5]).filter(Boolean).sort();

  const START = 'http://a.test/start';
  const kinds = {
    '-u': [['-u', 'user:pw'], 'Basic dXNlcjpwdw=='],
    '--oauth2-bearer': [['--oauth2-bearer', 'tok'], 'Bearer tok'],
    '-H Authorization': [['-H', 'Authorization: Bearer tok'], 'Bearer tok'],
  };
  const redirect = async (to, kept) => {
    for (const [kind, [args, sent]] of Object.entries(kinds)) {
      await seen();
      await ok('-L', ...args, '-H', 'Cookie: k=v', `${START}?to=${encodeURIComponent(to)}`);
      const [one, two, ...rest] = await seen();
      assert.equal(rest.length, 0);
      assert.deepEqual([one.url, one.authorization, one.cookie], [START, sent, 'k=v'], kind);
      assert.deepEqual([two.url, two.authorization, two.cookie], [to, kept ? sent : null, kept ? 'k=v' : null], `${kind} after the redirect to ${to}`);
    }
  };

  await runRows(assert, 'credentials', [
    ['a redirect on the same origin keeps -u, a bearer token, Authorization and Cookie', () => redirect('http://a.test/end', true)],
    ['a redirect to another host drops them', () => redirect('http://b.test/end', false)],
    ['a redirect to another port drops them', () => redirect('http://a.test:8081/end', false)],
    ['a redirect to another scheme drops them', () => redirect('https://a.test/end', false)],
    ['the next transfer on a reused connection has no credentials of its own to send', async () => {
      await seen();
      const out = await ok('-o', '/dev/null', '-w', '%{num_connects} ', '-u', 'user:pw', '-H', 'Cookie: k=v', 'https://a.test/one',
        '--next', '-sS', '-o', '/dev/null', '-w', '%{num_connects}', 'https://a.test/two');
      assert.equal(out, '1 0', 'the second transfer reuses the connection');
      assert.deepEqual((await seen()).map((q) => [q.url, q.authorization, q.cookie]), [
        ['https://a.test/one', 'Basic dXNlcjpwdw==', 'k=v'],
        ['https://a.test/two', null, null],
      ]);
    }],
    ['--proxy-user goes to the proxy, -u to the origin', async () => {
      const args = ['--noproxy', '', '-x', `http://${PROXY}:3129`, '-U', 'pu:pp', '-u', 'user:pw', 'https://origin.test/'];
      const { r, heads } = await requestsTo(`${PROXY}:3129`, () => curl(...args));
      assert.equal(r.status, 7, `rc=${r.status}: ${r.stderr}`);
      assert.ok(heads.length >= 1);
      for (const head of heads) {
        assert.match(head, /^CONNECT origin\.test:443 HTTP\/1\.1\r\n/);
        assert.match(head, /\r\nProxy-Authorization: Basic cHU6cHA=(\r\n|$)/);
        assert.doesNotMatch(head, /\r\nAuthorization:/i);
      }
      await seen();
      await ok('-U', 'pu:pp', '-u', 'user:pw', 'https://a.test/tunnelled');
      assert.deepEqual(await seen(), [{ url: 'https://a.test/tunnelled', authorization: 'Basic dXNlcjpwdw==', cookie: null, proxyAuthorization: null }]);
    }],
    ["a proxy's 401 to CONNECT is an error, not the origin asking for a password", async () => {
      const args = ['--noproxy', '', '-x', `http://${PROXY}:3128`, '--anyauth', '-u', 'user:pw', 'https://origin.test/'];
      const { r, heads } = await requestsTo(`${PROXY}:3128`, () => curl(...args));
      assert.equal(r.status, 7, `rc=${r.status}: ${r.stderr}`);
      assert.equal(heads.length, 1, `curl sent ${heads.length} CONNECT requests, not 1`);
      assert.doesNotMatch(heads[0], /authorization/i);
    }],
    ['%{url_effective} and %{redirect_url} show no .netrc password', async () => {
      const w = await run(['bash', '-c', 'cat > netrc'], { cwd, stdin: `machine ${AT} login user password pw\n` });
      assert.equal(w.status, 0, w.stderr);
      const args = ['--noproxy', '*', '--netrc-file', 'netrc', '-w', '%{url_effective} %{redirect_url}'];
      const got = [await ok(...args, '-L', `http://${AT}:8001/start`), await ok(...args, `http://${AT}:8001/start`)];
      assert.deepEqual(got, [`http://${AT}:8001/next `, `http://${AT}:8001/start http://${AT}:8001/next`], `curl -w printed ${JSON.stringify(got)}`);
    }],
    ['a secure cookie is not taken over plain http to localhost through a proxy', async () => {
      await ok('--noproxy', '', '-x', `http://${PROXY}:3130`, '-c', 'local.jar', 'http://localhost:8080/');
      const got = await cookies('local.jar');
      assert.deepEqual(got, ['plain'], `the jar has ${JSON.stringify(got)}`);
    }],
    ['a cookie in a 103 response is not taken', async () => {
      await ok('--noproxy', '*', '-c', 'early.jar', `http://${AT}:8002/`);
      const got = await cookies('early.jar');
      assert.deepEqual(got, ['final'], `the jar has ${JSON.stringify(got)}`);
    }],
  ]);
}
