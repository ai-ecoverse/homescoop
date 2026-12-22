import { rawPeer, runRows } from './lib/rows.mjs';

const AT = '100.64.1.2';
const DAY = 24 * 60 * 60 * 1000;

async function responder(req) {
  const u = new URL(req.url);
  const headers = [['Content-Type', 'text/plain']];
  if (u.pathname.startsWith('/long-cookie/')) headers.push(['Set-Cookie', `big=${'v'.repeat(4000)}`]);
  if (u.pathname === '/hsts') headers.push(['Strict-Transport-Security', 'max-age=31536000']);
  if (u.pathname === '/hsts-long') headers.push(['Strict-Transport-Security', 'max-age=1152921504606846976']);
  const cookie = (req.headers.find(([k]) => k.toLowerCase() === 'cookie') || [])[1] || 'none';
  return { headers, body: `cookie=${cookie}\n` };
}

const reply = (headers, body, early = '') =>
  rawPeer(`${early}HTTP/1.1 200 OK\r\n${headers.map((h) => `${h}\r\n`).join('')}Connection: close\r\n\r\n${body}`);
const NAMED = 'Content-Disposition: attachment; filename="report.txt"';

const PEERS = {
  [`${AT}:8001`]: reply([NAMED, 'Content-Length: 4'], 'new\n'),
  [`${AT}:8002`]: reply([NAMED, 'Content-Length: 4'], 'new\n', 'HTTP/1.1 103 Early Hints\r\nLink: </style.css>; rel=preload\r\n\r\n'),
  [`${AT}:8003`]: reply(['Content-Disposition: inline', NAMED, 'Content-Length: 4'], 'new\n'),
  [`${AT}:8004`]: reply(['ETag: "new"', NAMED, 'Content-Length: 4'], 'new\n'),
  [`${AT}:8005`]: reply(['ETag: "new"', 'Content-Length: 400'], 'cut off\n'),
  [`${AT}:8006`]: reply(['ETag: "new"', 'Content-Length: 4'], 'new\n'),
};

const stamp = (days) => new Date(Date.now() + days * DAY).toISOString().replaceAll('-', '').replace('T', ' ').slice(0, 17);
const stampToMs = (s) => Date.parse(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T${s.slice(9)}Z`);

export default async function files(ctx) {
  const { run, serve, uplink, assert } = ctx;
  await serve(responder);
  await uplink({ names: {}, peers: PEERS });
  let n = 0;
  const work = async (seed = {}) => {
    const cwd = `/root/files-${(n += 1)}`;
    const mk = await run(['mkdir', '-p', cwd], { cwd: '/root' });
    assert.equal(mk.status, 0, `mkdir ${cwd}: ${mk.stderr}`);
    for (const [name, text] of Object.entries(seed)) {
      const w = await run(['bash', '-c', 'cat > "$1"', 'seed', name], { cwd, stdin: text });
      assert.equal(w.status, 0, `seed ${name}: ${w.stderr}`);
    }
    const cat = async (name) => (await run(['cat', name], { cwd })).stdout;
    const ls = async () => (await run(['ls'], { cwd })).stdout.trim().split('\n').join(' ');
    const curl = (...args) => run(['curl', '-sS', ...args], { cwd });
    return { cat, ls, curl };
  };
  const keepsExisting = async (port, ...more) => {
    const d = await work({ 'report.txt': 'mine\n' });
    const r = await d.curl('--noproxy', '*', '-O', '-J', ...more, `http://${AT}:${port}/report.txt`);
    assert.equal(await d.cat('report.txt'), 'mine\n', `rc=${r.status}, report.txt is ${JSON.stringify((await d.cat('report.txt')).slice(0, 80))}`);
    assert.equal(r.status, 23, `rc=${r.status}, not 23: ${r.stderr}`);
    return d;
  };
  const etag = async (port, status) => {
    const d = await work({ tag: '"old"\n' });
    const r = await d.curl('--noproxy', '*', '--etag-save', 'tag', '-o', 'body', `http://${AT}:${port}/`);
    assert.equal(r.status, status, `rc=${r.status}: ${r.stderr}`);
    return d.cat('tag');
  };
  const hstsEntries = async (d) =>
    Object.fromEntries((await d.cat('hsts')).split('\n').map((l) => /^(\S+) "(.*)"$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2]]));

  await runRows(assert, 'files', [
    ['-OJ writes the file the server names, headers first with -i', async () => {
      const d = await work();
      const r = await d.curl('--noproxy', '*', '-O', '-J', '-i', `http://${AT}:8002/other`);
      assert.equal(r.status, 0, `rc=${r.status}: ${r.stderr}`);
      assert.equal(await d.ls(), 'report.txt');
      const text = await d.cat('report.txt');
      assert.match(text, /^HTTP\/1\.1 103 Early Hints\r\n(?:.*\r\n)*\r\nHTTP\/1\.1 200 OK\r\n(?:.*\r\n)*\r\nnew\n$/, JSON.stringify(text));
    }],
    ['-OJ keeps an existing file', () => keepsExisting(8001)],
    ['-OJi keeps an existing file after a 103 response', () => keepsExisting(8002, '-i')],
    ['-OJi keeps an existing file when the first Content-Disposition has no name', () => keepsExisting(8003, '-i')],
    ['-OJi --etag-save keeps an existing file when ETag comes first', () => keepsExisting(8004, '-i', '--etag-save', 'tag')],
    ['--etag-save stores the ETag of a complete download', async () => {
      assert.equal(await etag(8006, 0), '"new"\n');
    }],
    ['--etag-save keeps the old ETag when the download is cut off', async () => {
      const got = await etag(8005, 18);
      assert.equal(got, '"old"\n', `the ETag file has ${JSON.stringify(got)}`);
    }],
    ['a cookie jar with a long cookie keeps its other cookies', async () => {
      const line = (host, name) => `${host}\tFALSE\t/\tFALSE\t0\t${name}\t1\n`;
      const d = await work({ jar: `# Netscape HTTP Cookie File\n\n${line('a.test', 'aa')}${line('z.test', 'zz')}` });
      const long = `http://m.test/long-cookie/${'p'.repeat(1200)}/x`;
      for (const url of [long, 'http://other.test/', 'http://other.test/']) {
        const r = await d.curl('-b', 'jar', '-c', 'jar', url);
        assert.equal(r.status, 0, `rc=${r.status}: ${r.stderr}`);
      }
      const names = (await d.cat('jar')).split('\n').map((l) => l.split('\t')[5]).filter(Boolean).sort();
      assert.deepEqual(names, ['aa', 'big', 'zz'], `the jar has ${JSON.stringify(names)}`);
      for (const [host, want] of [['a.test', 'aa=1'], ['z.test', 'zz=1']]) {
        const r = await d.curl('-b', 'jar', `http://${host}/`);
        assert.equal(r.stdout, `cookie=${want}\n`, host);
      }
    }],
    ['an HSTS file keeps its entries and takes a very long max-age as two years', async () => {
      const seed = { 'one.test': stamp(300), '.two.test': stamp(301) };
      const d = await work({ hsts: Object.entries(seed).map(([h, s]) => `${h} "${s}"\n`).join('') });
      const r = await d.curl('--hsts', 'hsts', 'https://m.test/hsts-long');
      assert.equal(r.status, 0, `rc=${r.status}: ${r.stderr}`);
      const got = await hstsEntries(d);
      assert.deepEqual(Object.keys(got).sort(), ['.two.test', 'm.test', 'one.test']);
      assert.deepEqual([got['one.test'], got['.two.test']], [seed['one.test'], seed['.two.test']]);
      const days = Math.round((stampToMs(got['m.test']) - Date.now()) / DAY);
      assert.equal(days, 730, `m.test is stored until ${got['m.test']}`);
    }],
    ['an HSTS file keeps a subdomain that outlives its parent', async () => {
      const seed = { '.example.test': stamp(2), '.child.example.test': stamp(300) };
      const d = await work({ hsts: Object.entries(seed).map(([h, s]) => `${h} "${s}"\n`).join('') });
      const r = await d.curl('--hsts', 'hsts', 'https://m.test/hsts');
      assert.equal(r.status, 0, `rc=${r.status}: ${r.stderr}`);
      const got = await hstsEntries(d);
      assert.deepEqual(Object.keys(got).sort(), ['.child.example.test', '.example.test', 'm.test'], `the file has ${Object.keys(got).join(', ')}`);
      assert.equal(got['.child.example.test'], seed['.child.example.test']);
    }],
    ['an HSTS entry turns http into https', async () => {
      const d = await work({ hsts: `.example.test "${stamp(2)}"\n` });
      const r = await d.curl('--hsts', 'hsts', '-o', '/dev/null', '-w', '%{url_effective}', 'http://www.example.test/');
      assert.equal(r.stdout, 'https://www.example.test/');
    }],
  ]);
}
