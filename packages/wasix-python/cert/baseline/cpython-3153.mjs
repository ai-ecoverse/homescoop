import { observe } from '../cpython-3153.mjs';

export default async function (ctx) {
  const { assert } = ctx;
  assert.equal(ctx.installed[0].version, '3.15.2-2');
  assert.equal(ctx.kernel.version, '1.195.29');
  const rows = await observe(ctx);
  assert.deepEqual(rows.version, [3, 15, 2]);
  assert.equal(rows.expat[0], 'expat_2.9.0');
  for (const key of ['path', 'domain']) assert.equal(rows.cookie[key][0], 'ok', `${key}: ${JSON.stringify(rows.cookie[key])}`);
  assert.equal(rows.cookie.path[1], 'Set-Cookie: sid=v; Path=/; Secure');
  assert.notEqual(rows.getaddrinfo.host[0], 'ValueError');
  assert.deepEqual(rows.getaddrinfo.host, rows.getaddrinfo.plain, 'the host is cut at the null character');
  assert.notEqual(rows.getaddrinfo.port[0], 'ValueError');
  assert.deepEqual(rows.getaddrinfo.port, rows.getaddrinfo.plain, 'the port is cut at the null character');
  assert.deepEqual(rows.pip, ['26.2.2', '26.2.2']);
  assert.equal(rows.build_details.micro, 2);
  assert.notEqual(rows.build_details.extensions[0], rows.build_details.ext_suffix);
  assert.equal(rows.build_details.extension_suffix, null);
  assert.equal(rows.venv.activate, '0o644', 'bin/activate copies the template mode whatever the umask');
  console.log(`cpython-3153 NEGATIVE: 3.15.2-2 has expat 2.9.0 and pip 26.2.2, accepts a ; in a cookie path and domain, cuts getaddrinfo's host and port at a null character, lists ${rows.build_details.extensions[0]} first in build-details.json and writes bin/activate 0644 under umask 077; communicate with a timeout: ${JSON.stringify(rows.communicate_timeout)}`);
}
