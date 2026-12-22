import { createHash } from 'node:crypto';

const SHA = '0123456789abcdef0123456789abcdef01234567';

async function responder(req) {
  const u = new URL(req.url);
  const algorithm = /^\/digest\/([\w-]+)\.git\/info\/refs$/.exec(u.pathname)?.[1];
  if (!algorithm) return { status: 404, statusText: 'Not Found', headers: [['content-type', 'text/plain']], body: 'nope\n' };
  const auth = req.headers.find(([k]) => k.toLowerCase() === 'authorization')?.[1];
  (window.digestLog ??= []).push(auth ?? null);
  if (!auth) return { status: 401, statusText: 'Unauthorized', headers: [['www-authenticate', `Digest realm="cert", nonce="n0nce", qop="auth", algorithm=${algorithm}`]], body: 'log in\n' };
  const pkt = (s) => (s.length + 4).toString(16).padStart(4, '0') + s;
  const sha = '0123456789abcdef0123456789abcdef01234567';
  return {
    headers: [['content-type', 'application/x-git-upload-pack-advertisement'], ['cache-control', 'no-cache']],
    body: `${pkt('# service=git-upload-pack\n')}0000${pkt(`${sha} refs/heads/main\0agent=git/fake\n`)}0000`,
  };
}

export default async function digest(ctx) {
  const { run, assert, addUser, serve, page } = ctx;
  await serve(responder);
  await addUser({ name: 'ned' });
  for (const user of ['root', 'ned']) {
    const ls = async (algorithm) => {
      await page.evaluate(() => { window.digestLog = []; });
      const r = await run(['git', 'ls-remote', `https://user:pw@cert.test/digest/${algorithm}.git`], { cwd: '/tmp', env: { GIT_TERMINAL_PROMPT: '0' }, ...(user !== 'root' && { user }) });
      return { ...r, log: await page.evaluate(() => window.digestLog) };
    };
    for (const [algorithm, hash] of [['MD5', 'md5'], ['SHA-256', 'sha256']]) {
      const h = (s) => createHash(hash).update(s).digest('hex');
      const r = await ls(algorithm);
      assert.equal(r.status, 0, `${user}: git logs in with Digest ${algorithm}: ${r.stdout}${r.stderr}`);
      assert.equal(r.stdout, `${SHA}\trefs/heads/main\n`, `${user}: ${algorithm}: ${r.stdout}`);
      const f = Object.fromEntries([...r.log.at(-1).matchAll(/(\w+)=(?:"([^"]*)"|([^",\s]+))/g)].map((m) => [m[1], m[2] ?? m[3]]));
      const want = h(`${h('user:cert:pw')}:n0nce:${f.nc}:${f.cnonce}:auth:${h(`GET:${f.uri}`)}`);
      assert.equal(f.response, want, `${user}: ${algorithm}: ${r.log.at(-1)}`);
    }
    const no = await ls('SHA-512-256');
    assert.equal(no.status, 128, `${user}: git can't log in where Digest SHA-512-256 is the only offer: rc=${no.status} ${no.stdout}${no.stderr}`);
    assert.match(no.stderr, /fatal: Authentication failed for 'https:\/\/cert\.test\/digest\/SHA-512-256\.git\/'/, `${user}: ${no.stderr}`);
    assert.ok(no.log.length > 0 && no.log.every((a) => a === null), `${user}: git sends no credentials: ${JSON.stringify(no.log)}`);
  }
  console.log('git digest: as root and ned, https logins with Digest MD5 and SHA-256 work; where SHA-512-256 is the only offer git fails with Authentication failed, rc 128, and sends no credentials');
}
