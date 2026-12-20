import { createHash } from 'node:crypto';
import { detached } from './lib/detached.mjs';
import { pythonUnderTest } from './lib/version.mjs';

const CRASH = /panicked|wasm trap|unreachable|RuntimeError/;
export const ROOT = '/srv/uvn';
export const INDEX = 'pypi.test';
export const PROXY = 'http://127.0.0.1:3128';
export const CA = '/etc/ssl/certs/slicc-kernel-ca.pem';
export const BUDGET_S = 150;
export const QUICK_S = 60;
export const HELLO = 'hello over the index';
export const PORT = 18765;
export const SINCE = '0.13.15-4';

export const DECOY_CA = `-----BEGIN CERTIFICATE-----
MIIBejCCASCgAwIBAgIUVTMLtKUXhLNhIhmQiIQ8WMhSLNwwCgYIKoZIzj0EAwIw
IjEgMB4GA1UEAwwXaG9tZXNjb29wIGNlcnQgZGVjb3kgQ0EwIBcNMjYxMDA5MTcw
OTM3WhgPMjEyNjA5MTUxNzA5MzdaMCIxIDAeBgNVBAMMF2hvbWVzY29vcCBjZXJ0
IGRlY295IENBMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE/TMSJELEOITBRPuB
cmBf4meqXUgzoCELxJOs3hlV1QJHijgmPmrut4eak18G7RdYdY4mFKLGkjVVUrjy
R5LWaqMyMDAwHQYDVR0OBBYEFP0MmyVlQ8xDflSyX1HrBR56yoZCMA8GA1UdEwEB
/wQFMAMBAf8wCgYIKoZIzj0EAwIDSAAwRQIhAPgov50uSXyN4V+xve6j+J4Vj0Jm
2kTV6HVbVm4c1XnCAiA7+Rd3tWEZR14eORFRylER2Q7RXS2nywUx+ePgmISgrg==
-----END CERTIFICATE-----
`;

export const MAKE = String.raw`
import base64, hashlib, zipfile
def digest(data):
    return base64.urlsafe_b64encode(hashlib.sha256(data).digest()).rstrip(b'=').decode()
def wheel(name, version, files, requires=()):
    info = f'{name}-{version}.dist-info'
    files = dict(files)
    files[f'{info}/METADATA'] = f'Metadata-Version: 2.1\nName: {name}\nVersion: {version}\n' + ''.join(f'Requires-Dist: {r}\n' for r in requires)
    files[f'{info}/WHEEL'] = 'Wheel-Version: 1.0\nGenerator: homescoop\nRoot-Is-Purelib: true\nTag: py3-none-any\n'
    record = ''.join(f'{p},sha256={digest(d.encode())},{len(d.encode())}\n' for p, d in files.items()) + f'{info}/RECORD,,\n'
    files[f'{info}/RECORD'] = record
    with zipfile.ZipFile(f'wheels/{name}-{version}-py3-none-any.whl', 'w') as z:
        for p, d in files.items():
            z.writestr(zipfile.ZipInfo(p, (2026, 1, 1, 0, 0, 0)), d)
wheel('netdep', '1.0', {'netdep.py': 'VALUE = "over the index"\n'})
wheel('nethello', '0.9', {'nethello.py': 'HELLO = "old"\n'}, requires=['netdep'])
wheel('nethello', '1.0', {'nethello.py': 'from netdep import VALUE\nHELLO = "hello " + VALUE\n'}, requires=['netdep>=1.0'])
`;

export const PYPROJECT = (minor, url) => `[project]\nname = "netapp"\nversion = "0.1.0"\nrequires-python = ">=${minor}"\ndependencies = ["nethello"]\n\n[[tool.uv.index]]\nname = "cert"\nurl = "${url}"\ndefault = true\n`;

export async function responder (req) {
  const u = new URL(req.url);
  window.uvnLog.push(`${req.method} ${req.url}`);
  if (u.hostname === 'down.test') throw new Error('cert: no route to down.test');
  if (u.hostname === 'hang.test') return new Promise(() => {});
  if (u.hostname !== 'pypi.test') return { status: 404, headers: [['content-type', 'text/plain']], body: 'no such host\n' };
  const files = window.uvnFiles;
  const project = /^\/simple\/([a-z0-9-]+)\/$/.exec(u.pathname);
  if (project) {
    const prefix = `${project[1].replace(/-/g, '_')}-`;
    const names = Object.keys(files).filter((n) => n.startsWith(prefix)).sort();
    if (!names.length) return { status: 404, headers: [['content-type', 'text/html']], body: '<!DOCTYPE html>\n<html><body>not found</body></html>\n' };
    const links = names.map((n) => `<a href="/files/${n}#sha256=${files[n].sha256}">${n}</a><br>`).join('\n');
    return { headers: [['content-type', 'text/html']], body: `<!DOCTYPE html>\n<html><body>\n${links}\n</body></html>\n` };
  }
  const file = /^\/files\/([^/]+)$/.exec(u.pathname);
  if (file && files[file[1]]) {
    const bytes = Uint8Array.from(atob(files[file[1]].b64), (c) => c.charCodeAt(0));
    return { headers: [['content-type', 'application/octet-stream']], body: bytes };
  }
  return { status: 404, headers: [['content-type', 'text/plain']], body: 'not found\n' };
}

const show = (script, r) => `${script}: rc=${r.status}${r.seconds === undefined ? '' : ` in ${r.seconds} s`}\nstdout=${r.stdout}\nstderr=${r.stderr}`;
const quote = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

export function checkEnv (assert, r) {
  assert.equal(r.status, 0, show('the network environment', r));
  const [http, https, ca, pem, hostname, noProxy, ...rest] = r.stdout.split('\n');
  assert.deepEqual([http, https, ca, pem, rest.join('\n')], [PROXY, PROXY, CA, '-----BEGIN CERTIFICATE-----', ''], `the kernel gives every process its realm proxy (http_proxy, https_proxy) and its CA (SSL_CERT_FILE): ${r.stdout}`);
  const bypass = (noProxy || '').split(',');
  for (const n of ['localhost', '.localhost', '127.0.0.0/8', hostname]) assert.ok(bypass.includes(n), `no_proxy has ${n}, so uv dials it itself: ${noProxy}`);
  return hostname;
}

export function checkInstalled (assert, script, r, names) {
  assert.doesNotMatch(r.stderr, CRASH, `${show(script, r)}\nno crash`);
  assert.equal(r.status, 0, show(script, r));
  for (const n of names) assert.match(r.stderr, new RegExp(`^ \\+ ${quote(n)}$`, 'm'), `${show(script, r)}\nuv installs ${n} from the index`);
}

export function checkReached (assert, what, log, scheme, wants) {
  const seen = JSON.stringify(log);
  assert.ok(log.length > 0, `${what}: the index saw uv's requests: ${seen}`);
  for (const line of log) assert.ok(line.startsWith('GET ') || line.startsWith('HEAD '), `${what}: ${line}`);
  for (const line of log) assert.ok(line.split(' ')[1].startsWith(`${scheme}://${INDEX}/`), `${what}: every request reached ${scheme}://${INDEX} through the kernel's transport: ${seen}`);
  for (const w of wants) assert.ok(log.includes(`GET ${scheme}://${INDEX}${w}`), `${what}: GET ${scheme}://${INDEX}${w}: ${seen}`);
}

export function checkUntrusted (assert, script, r, log) {
  assert.doesNotMatch(r.stderr, CRASH, `${show(script, r)}\nuv's own error, not a crash`);
  assert.equal(r.status, 2, `${show(script, r)}\nan index uv cannot verify is an error (2)`);
  assert.match(r.stderr, new RegExp(`^error: Failed to fetch: https://${quote(INDEX)}/simple/nethello/$`, 'm'), `${show(script, r)}\nuv names the index page it could not fetch`);
  assert.match(r.stderr, /^ {2}cause: invalid peer certificate: UnknownIssuer$/m, `${show(script, r)}\nrustls refuses the kernel's certificate: its issuer is not one uv trusts`);
  assert.doesNotMatch(r.stderr, /^ \+ /m, `${show(script, r)}\nnothing is installed`);
  assert.ok(r.seconds <= QUICK_S, `${show(script, r)}\nthe refusal comes within ${QUICK_S} s, not a hang`);
  assert.deepEqual(log, [], `the handshake fails before any request reaches the index: ${JSON.stringify(log)}`);
}

export function checkUnreachable (assert, script, r, url, why) {
  assert.doesNotMatch(r.stderr, CRASH, `${show(script, r)}\nuv's own error, not a crash`);
  assert.equal(r.status, 2, `${show(script, r)}\nan index uv cannot reach is an error (2)`);
  assert.match(r.stderr, new RegExp(`^(?:error| {2}cause): Failed to fetch: ${quote(url)}$`, 'm'), `${show(script, r)}\nuv names the index page it could not fetch`);
  for (const w of why) assert.match(r.stderr, w, `${show(script, r)}\nuv says why: ${w}`);
  assert.doesNotMatch(r.stderr, /^ \+ /m, `${show(script, r)}\nnothing is installed`);
  assert.ok(r.seconds <= QUICK_S, `${show(script, r)}\nuv gives up within ${QUICK_S} s`);
}

export function retries (stderr) {
  const m = /^error: Request failed after (\d+) retries in [\d.]+s$/m.exec(stderr);
  return m ? Number(m[1]) : 0;
}

export function checkLocal (assert, script, r, host) {
  assert.doesNotMatch(r.stderr, /operation not supported on this platform/, `${show(script, r)}\nuv resolves ${host} with the kernel's resolver (${SINCE}, crates/hyper-util's GaiResolver on wasix_net::resolve); 0.13.15-3 resolves with std, which has no lookup on wasip1`);
  checkInstalled(assert, script, r, ['nethello==1.0', 'netdep==1.0']);
}

export function checkNoRoute (assert, script, r) {
  checkUnreachable(assert, script, r, `https://${INDEX}/simple/nethello/`, [/^ {2}cause: dns error$/m, new RegExp(`^ {2}cause: cannot resolve \`${quote(INDEX)}\`: .+$`, 'm')]);
  assert.doesNotMatch(r.stderr, /operation not supported on this platform/, `${show(script, r)}\nthe kernel's resolver answers that it has no ${INDEX} (${SINCE}); 0.13.15-3 never asks it`);
}

export function checkLock (assert, lock, url, shas) {
  for (const [name, version] of [['nethello', '1.0'], ['netdep', '1.0']]) {
    const entry = new RegExp(`^\\[\\[package\\]\\]\\nname = "${name}"\\nversion = "${quote(version)}"\\nsource = \\{ registry = "${quote(url)}" \\}$`, 'm');
    assert.match(lock || '', entry, `uv.lock takes ${name} ${version} from [[tool.uv.index]] ${url}: ${lock}`);
    const file = `${name}-${version}-py3-none-any.whl`;
    assert.match(lock || '', new RegExp(`\\{ url = "${quote(url.replace(/\/simple$/, ''))}/files/${quote(file)}", hash = "sha256:${shas[file]}"`), `uv.lock records ${file}'s URL on the index and the sha256 its page gave: ${lock}`);
  }
  assert.doesNotMatch(lock || '', /pypi\.org|pythonhosted/, `nothing comes from PyPI: ${lock}`);
}

export default async function (ctx) {
  const { run, write, read, readBytes, page, serve, assert } = ctx;
  const python = await pythonUnderTest(read);
  const clean = 'unset VIRTUAL_ENV CONDA_PREFIX UV_CACHE_DIR UV_CONFIG_FILE UV_INDEX_URL UV_DEFAULT_INDEX UV_INDEX UV_EXTRA_INDEX_URL UV_FIND_LINKS UV_NO_INDEX UV_OFFLINE;';
  const sh = (script, cwd = ROOT) => {
    console.log(`wasi-uv: ${cwd}$ ${script}`);
    return run(['bash', '-c', `${clean} ${script}`], { cwd });
  };
  const ok = async (script, cwd) => {
    const r = await sh(script, cwd);
    assert.equal(r.status, 0, show(script, r));
    return r;
  };
  const polled = detached(ctx, { budgetMs: BUDGET_S * 1000, pollMs: 1000, root: ROOT });
  const timed = (script, cwd = ROOT) => polled(`${clean} ${script}`, cwd);
  const since = () => page.evaluate(() => window.uvnLog.splice(0));
  const pip = (venv, index, extra = '') => `${extra}UV_CACHE_DIR=${ROOT}/cache/${venv} uv pip install --python ${venv} --index-url ${index} nethello`;

  await ok(`rm -rf ${ROOT} && mkdir -p ${ROOT}/wheels ${ROOT}/app ${ROOT}/www/simple/nethello ${ROOT}/www/simple/netdep`, '/');
  await write(`${ROOT}/make.py`, MAKE);
  await write(`${ROOT}/decoy.pem`, DECOY_CA);
  const made = await ok('python3 make.py && ls wheels');
  const names = made.stdout.trim().split('\n');
  assert.deepEqual(names, ['netdep-1.0-py3-none-any.whl', 'nethello-0.9-py3-none-any.whl', 'nethello-1.0-py3-none-any.whl'], made.stdout);
  const files = {};
  const shas = {};
  for (const n of names) {
    const bytes = await readBytes(`${ROOT}/wheels/${n}`);
    shas[n] = createHash('sha256').update(bytes).digest('hex');
    files[n] = { b64: bytes.toString('base64'), sha256: shas[n] };
  }
  await page.evaluate((f) => {
    window.uvnFiles = f;
    window.uvnLog = [];
  }, files);
  await serve(responder);

  const hostname = checkEnv(assert, await sh('printf "%s\\n" "$http_proxy" "$https_proxy" "$SSL_CERT_FILE" && head -1 "$SSL_CERT_FILE" && hostname && printf "%s\\n" "$no_proxy"'));
  const wants = ['/simple/nethello/', '/simple/netdep/', '/files/nethello-1.0-py3-none-any.whl', '/files/netdep-1.0-py3-none-any.whl'];
  for (const [scheme, venv] of [['http', 'vh'], ['https', 'vs']]) {
    await ok(`uv venv -q ${venv}`);
    await since();
    const install = pip(venv, `${scheme}://${INDEX}/simple`);
    checkInstalled(assert, install, await timed(install), ['nethello==1.0', 'netdep==1.0']);
    checkReached(assert, install, await since(), scheme, wants);
    const imported = await ok(`${venv}/bin/python -c 'import nethello; print(nethello.HELLO)'`);
    assert.equal(imported.stdout, `${HELLO}\n`, `nethello 1.0 and netdep from ${scheme}://${INDEX} import: ${imported.stdout}`);
  }

  await ok('uv venv -q vt');
  await since();
  for (const [what, extra] of [['a decoy CA in SSL_CERT_FILE', `SSL_CERT_FILE=${ROOT}/decoy.pem `], ['no SSL_CERT_FILE, so uv\'s bundled webpki roots', 'env -u SSL_CERT_FILE ']]) {
    console.log(`wasi-uv: ${what}`);
    const install = pip('vt', `https://${INDEX}/simple`, extra);
    checkUntrusted(assert, install, await timed(install), await since());
  }
  await ok('uv venv -q vi');
  const insecure = pip('vi', `https://${INDEX}/simple`, `SSL_CERT_FILE=${ROOT}/decoy.pem `).replace(' --index-url', ` --allow-insecure-host ${INDEX} --index-url`);
  checkInstalled(assert, insecure, await timed(insecure), ['nethello==1.0', 'netdep==1.0']);
  checkReached(assert, insecure, await since(), 'https', wants);

  const url = `https://${INDEX}/simple`;
  await write(`${ROOT}/app/pyproject.toml`, PYPROJECT(python.minor, url));
  const lock = `UV_CACHE_DIR=${ROOT}/cache/lock uv lock`;
  const locked = await timed(lock, `${ROOT}/app`);
  assert.doesNotMatch(locked.stderr, CRASH, show(lock, locked));
  assert.equal(locked.status, 0, show(lock, locked));
  assert.match(locked.stderr, /^Resolved 3 packages in /m, show(lock, locked));
  checkReached(assert, lock, await since(), 'https', ['/simple/nethello/', '/simple/netdep/']);
  checkLock(assert, await read(`${ROOT}/app/uv.lock`), url, shas);
  const sync = `UV_CACHE_DIR=${ROOT}/cache/sync uv sync`;
  checkInstalled(assert, sync, await timed(sync, `${ROOT}/app`), ['nethello==1.0', 'netdep==1.0']);
  const synced = await since();
  for (const w of ['/files/nethello-1.0-py3-none-any.whl', '/files/netdep-1.0-py3-none-any.whl']) {
    assert.ok(synced.includes(`GET https://${INDEX}${w}`), `uv sync downloads the locked wheels from the index: GET https://${INDEX}${w}: ${JSON.stringify(synced)}`);
  }
  const ran = await ok(`UV_CACHE_DIR=${ROOT}/cache/sync uv run --frozen python -c 'import nethello, sys; print(nethello.HELLO, sys.prefix)'`, `${ROOT}/app`);
  assert.equal(ran.stdout, `${HELLO} ${ROOT}/app/.venv\n`, `uv run imports what uv sync installed: ${ran.stdout}${ran.stderr}`);

  await ok('cp wheels/nethello-* www/simple/nethello/ && cp wheels/netdep-* www/simple/netdep/');
  const started = await sh(`cd www && (python3 -m http.server ${PORT} --bind 0.0.0.0 >>../www.log 2>&1 </dev/null & echo $! >../www.pid) && for i in $(seq 1 100); do python3 -c 'import socket; socket.create_connection(("127.0.0.1", ${PORT}), 1)' 2>/dev/null && exit 0; sleep 0.2; done; exit 1`);
  try {
    assert.equal(started.status, 0, show('python3 -m http.server', started));
    const hosts = ['127.0.0.1', 'localhost', 'index.localhost', hostname];
    for (const [i, host] of hosts.entries()) {
      await ok(`uv venv -q vl${i}`);
      await since();
      const install = pip(`vl${i}`, `http://${host}:${PORT}/simple`);
      checkLocal(assert, install, await timed(install), host);
      assert.deepEqual(await since(), [], `${host} is in no_proxy, so uv dials the index in the kernel itself, not through the proxy`);
    }
    const served = (await ok('cat www.log')).stdout;
    const pages = served.split('\n').filter((l) => l.includes('"GET /simple/nethello/ HTTP/1.1" 200'));
    assert.equal(pages.length, hosts.length, `the index in the kernel served nethello's page once for each of ${hosts.join(', ')}: ${served}`);
  } finally {
    const stopped = await sh('p=$(cat www.pid) && kill $p; for i in $(seq 1 50); do kill -0 $p 2>/dev/null || exit 0; sleep 0.1; done; exit 1');
    assert.equal(stopped.status, 0, show('kill the http.server', stopped));
  }

  const down = [
    ['down.test: the kernel\'s transport cannot reach it, so its proxy answers 502', 'https://down.test/simple', '', [/^ {2}cause: HTTP status server error \(502 Bad Gateway\) for url \(https:\/\/down\.test\/simple\/nethello\/\)$/m], (log, n) => n > 0 && log.length === n + 1 && log.every((l) => l === 'GET https://down.test/simple/nethello/')],
    ['127.0.0.1:9: loopback is in no_proxy, so uv dials it itself, and nothing listens', 'http://127.0.0.1:9/simple', '', [/^ {2}cause: tcp connect error$/m, /^ {2}cause: Connection refused \(os error \d+\)$/m], (log, n) => n > 0 && log.length === 0],
    ['hang.test: the index never answers, and UV_HTTP_TIMEOUT=5 gives up', 'https://hang.test/simple', 'UV_HTTP_TIMEOUT=5 UV_HTTP_RETRIES=0 ', [/^ {2}cause: operation timed out$/m], (log) => log.length === 1 && log[0] === 'GET https://hang.test/simple/nethello/'],
    ['https_proxy names a proxy that is not there', `https://${INDEX}/simple`, 'https_proxy=http://127.0.0.1:9 HTTPS_PROXY=http://127.0.0.1:9 ', [/^ {2}cause: tunnel error: failed to create underlying connection$/m, /^ {2}cause: Connection refused \(os error \d+\)$/m], (log, n) => n > 0 && log.length === 0],
  ];
  for (const [what, index, extra, why, logged] of down) {
    console.log(`wasi-uv: ${what}`);
    await since();
    const install = pip('vt', index, extra);
    const r = await timed(install);
    checkUnreachable(assert, install, r, `${index}/nethello/`, why);
    const log = await since();
    assert.ok(logged(log, retries(r.stderr)), `${what}: uv's retries (${retries(r.stderr)}) and what the index saw: ${JSON.stringify(log)}\n${show(install, r)}`);
  }

  await since();
  const direct = pip('vt', `https://${INDEX}/simple`, 'env -u https_proxy -u HTTPS_PROXY ');
  checkNoRoute(assert, direct, await timed(direct));
  assert.deepEqual(await since(), [], `without https_proxy uv asks the kernel's resolver for ${INDEX}, which has no such name: only the proxy reaches the index`);
  console.log(`network: uv pip install, uv lock and uv sync reach a served index over http and https through the kernel's proxy (CONNECT, TLS verified against SSL_CERT_FILE=${CA}); a decoy CA or no SSL_CERT_FILE is refused with UnknownIssuer; an index in the kernel installs by 127.0.0.1, localhost, index.localhost and ${hostname} (the kernel's resolver, ${SINCE}); an index that is down, refused, silent or behind a dead proxy fails with uv's error`);
}
