import { readFileSync } from 'node:fs';

const script = readFileSync(new URL('./fixtures/cpython-3153.py', import.meta.url), 'utf8');

export async function observe({ run, write, assert }) {
  const path = '/home/cpython-3153.py';
  await write(path, script);
  const r = await run(['python3', path], { cwd: '/home' });
  assert.equal(r.status, 0, `rc=${r.status}\n${r.stdout}\n${r.stderr}`);
  const rows = Object.fromEntries(r.stdout.trim().split('\n').map((line) => JSON.parse(line)));
  console.log('cpython-3153:', JSON.stringify(rows));
  assert.equal(rows.expat[1], 'x', 'xml.etree parses through pyexpat');
  assert.equal(rows.cookie.comment[0], 'ok', 'a ; in the comment attribute is still allowed');
  assert.deepEqual(rows.cookie.plain, ['ok', 'Set-Cookie: sid=v; Path=/app'], 'a plain path attribute');
  assert.equal(rows.pip[0], rows.pip[1], "site-packages' pip is ensurepip's bundled pip");
  assert.equal(rows.venv.template, '0o644', "the package's activate template is 0644");
  assert.deepEqual(rows.communicate, { same: true, size: 262144, rc: 0 }, 'communicate() sends 256 KiB through cat and reads it back');
  return rows;
}

export default async function (ctx) {
  const { assert } = ctx;
  const rows = await observe(ctx);
  assert.deepEqual(rows.version, [3, 15, 3]);
  assert.equal(rows.expat[0], 'expat_2.11.0', 'CPython 3.15.3 bundles libexpat 2.11.0 (gh-162493)');
  for (const key of ['path', 'domain']) {
    assert.equal(rows.cookie[key][0], 'CookieError', `a ; in the ${key} attribute raises CookieError (CVE-2026-16052): ${JSON.stringify(rows.cookie[key])}`);
    assert.match(rows.cookie[key][1], new RegExp(`Reserved character ';' is not allowed in cookie attribute value '${key}'`));
  }
  assert.deepEqual(rows.getaddrinfo.host, ['ValueError', 'getaddrinfo() host must not contain null characters'], 'a host with a null character is refused, not truncated (CVE-2026-116566)');
  assert.deepEqual(rows.getaddrinfo.port, ['ValueError', 'getaddrinfo() port must not contain null characters'], 'a port with a null character is refused, not truncated (CVE-2026-116566)');
  assert.deepEqual(rows.pip, ['26.3', '26.3'], 'CPython 3.15.3 bundles pip 26.3 (gh-161212)');
  const bd = rows.build_details;
  assert.equal(bd.micro, 3, 'build-details.json names 3.15.3');
  assert.equal(bd.ext_suffix, '.cpython-315-wasm32-wasix.so');
  assert.equal(bd.extensions[0], bd.ext_suffix, `build-details.json lists this python's extension suffix first, not the build machine's (gh-136267): ${JSON.stringify(bd)}`);
  assert.equal(bd.extension_suffix, bd.ext_suffix, `build-details.json abi.extension_suffix is this python's (gh-136267): ${JSON.stringify(bd)}`);
  assert.ok(!bd.extensions.some((s) => /linux|darwin|x86_64|aarch64|arm64/.test(s)), `no build-machine suffix in build-details.json: ${JSON.stringify(bd.extensions)}`);
  assert.equal(rows.venv.activate, '0o600', 'under umask 077, venv writes bin/activate 0600, from the umask, not the template (gh-127172)');
  const late = rows.communicate_timeout;
  assert.equal(late.outcome, 'TimeoutExpired', `communicate(1 MiB, timeout=0.5) to a child that never reads times out: ${JSON.stringify(late)}`);
  assert.ok(late.seconds < 2.5, `the timeout fires before the child exits at 3 s: ${JSON.stringify(late)}`);
  assert.equal(late.blocking, true, `stdin is blocking again after the timeout (gh-162016): ${JSON.stringify(late)}`);
}
