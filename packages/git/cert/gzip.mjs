async function responder(req) {
  const u = new URL(req.url);
  const through = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
  const header = (name) => req.headers.find(([k]) => k.toLowerCase() === name)?.[1] ?? '';
  const upload = async (args, stdin, type) => {
    window.gzipLog ??= [];
    const n = window.gzipLog.push({ method: req.method, accept: header('accept-encoding'), from: 0, to: 0 });
    const r = await window.kernel.run(['bash', '-c', `git upload-pack --stateless-rpc ${args} /srv/gzip.git > /srv/gzip-${n}`], { cwd: '/srv', env: { GIT_PROTOCOL: header('git-protocol') }, stdin });
    if (r.status !== 0) return { status: 500, statusText: 'Internal Server Error', headers: [], body: r.stderr };
    const raw = Uint8Array.from(atob((await window.opfs.readBase64(`srv/gzip-${n}`)) ?? ''), (c) => c.charCodeAt(0));
    const service = args ? new TextEncoder().encode('001e# service=git-upload-pack\n0000') : new Uint8Array();
    const body = await through(new Blob([service, raw]), new CompressionStream('gzip'));
    Object.assign(window.gzipLog[n - 1], { from: service.length + raw.length, to: body.length });
    return { headers: [['content-type', type], ['cache-control', 'no-cache'], ['content-encoding', 'gzip']], body };
  };
  if (req.method === 'GET' && u.pathname === '/gzip.git/info/refs') return upload('--http-backend-info-refs', '', 'application/x-git-upload-pack-advertisement');
  if (req.method === 'POST' && u.pathname === '/gzip.git/git-upload-pack') {
    const body = header('content-encoding') === 'gzip' ? await through(req.body, new DecompressionStream('gzip')) : req.body;
    return upload('', body, 'application/x-git-upload-pack-result');
  }
  return { status: 404, statusText: 'Not Found', headers: [['content-type', 'text/plain']], body: 'nope\n' };
}

export default async function gzip(ctx) {
  const { run, assert, addUser, serve, page } = ctx;
  const id = { GIT_AUTHOR_NAME: 'Z', GIT_AUTHOR_EMAIL: 'z@x', GIT_COMMITTER_NAME: 'Z', GIT_COMMITTER_EMAIL: 'z@x' };
  const made = await run(
    ['bash', '-c', 'mkdir -p /srv ~/gz && cd ~/gz && git init -q -b main . && head -c 300000 /dev/urandom > noise && for i in $(seq 1 20000); do echo "line $i"; done > text && git add . && git commit -qm one && echo two >> text && git commit -qam two && git clone -q --bare . /srv/gzip.git && git rev-parse HEAD && cksum < noise'],
    { cwd: '/tmp', env: id },
  );
  assert.equal(made.status, 0, `${made.stdout}${made.stderr}`);
  await serve(responder);
  await addUser({ name: 'max' });
  for (const user of ['root', 'max']) {
    await page.evaluate(() => { window.gzipLog = []; });
    const r = await run(
      ['bash', '-c', 'cd ~ && git clone -q https://cert.test/gzip.git gzc && git -C gzc rev-parse HEAD && cksum < gzc/noise && tail -n 2 gzc/text && git -C gzc fsck --strict --no-progress && git -C gzc status --short'],
      { cwd: '/tmp', env: { GIT_TERMINAL_PROMPT: '0' }, ...(user !== 'root' && { user }) },
    );
    assert.equal(r.status, 0, `${user}: git clone from a server that gzips every response: ${r.stdout}${r.stderr}`);
    assert.equal(r.stdout, `${made.stdout}line 20000\ntwo\n`, `${user}: ${JSON.stringify(r.stdout)}`);
    const log = await page.evaluate(() => window.gzipLog);
    assert.ok(log.length >= 2 && log.every((q) => /\bgzip\b/.test(q.accept) && q.to > 0), `${user}: git asks for gzip each time: ${JSON.stringify(log)}`);
    assert.ok(log.some((q) => q.method === 'POST' && q.from > 300000), `${user}: the pack came gzipped: ${JSON.stringify(log)}`);
  }
  console.log('git gzip: as root and max, a smart-HTTP clone over https from a server that gzips every response (refs and pack) is complete, fsck --strict clean');
}
