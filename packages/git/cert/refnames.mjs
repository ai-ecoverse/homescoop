async function responder(req) {
  const pkt = (s) => (s.length + 4).toString(16).padStart(4, '0') + s;
  const sha = '0123456789abcdef0123456789abcdef01234567';
  const u = new URL(req.url);
  if (req.method === 'GET' && u.pathname === '/refs.git/info/refs') {
    return {
      headers: [['content-type', 'application/x-git-upload-pack-advertisement'], ['cache-control', 'no-cache']],
      body: `${pkt('# service=git-upload-pack\n')}0000${pkt('version 2\n')}${pkt('agent=git/fake\n')}${pkt('ls-refs=unborn\n')}${pkt('fetch=shallow\n')}${pkt('object-format=sha1\n')}0000`,
    };
  }
  if (req.method === 'POST' && u.pathname === '/refs.git/git-upload-pack') {
    return {
      headers: [['content-type', 'application/x-git-upload-pack-result'], ['cache-control', 'no-cache']],
      body: `${pkt(`${sha} HEAD symref-target:refs/heads/ma*n\n`)}${pkt(`${sha} refs/heads/main\n`)}${pkt(`${sha} refs/heads/oth*r\n`)}0000`,
    };
  }
  return { status: 404, statusText: 'Not Found', headers: [['content-type', 'text/plain']], body: 'nope\n' };
}

export default async function refnames(ctx) {
  const { run, assert, addUser, serve } = ctx;
  const SHA = '0123456789abcdef0123456789abcdef01234567';
  await serve(responder);
  await addUser({ name: 'hal' });
  for (const user of ['root', 'hal']) {
    const ls = await run(['git', 'ls-remote', '--symref', 'https://cert.test/refs.git'], { cwd: '/tmp', env: { GIT_TERMINAL_PROMPT: '0' }, ...(user !== 'root' && { user }) });
    assert.equal(ls.status, 0, `${user}: ${ls.stdout}${ls.stderr}`);
    assert.equal(ls.stdout, `${SHA}\tHEAD\n${SHA}\trefs/heads/main\n`, `${user}: git ls-remote drops names that no ref can have (CVE-2026-113408): ${JSON.stringify(ls.stdout)}`);
    assert.match(ls.stderr, /warning: remote advertised invalid symref-target 'refs\/heads\/ma\*n', ignoring/, `${user}: ${ls.stderr}`);
    assert.match(ls.stderr, /warning: remote advertised invalid ref name 'refs\/heads\/oth\*r', ignoring/, `${user}: ${ls.stderr}`);
  }
  console.log('git refnames: as root and hal, ls-remote over https (protocol v2) ignores an invalid ref name and an invalid symref target, with a warning for each, and lists the valid refs');
}
