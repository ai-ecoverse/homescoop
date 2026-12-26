import { inPythonRange } from '../../../scripts/check-exact-pins.mjs';
import { PKG, SDK, ok } from './lib/gcloud.mjs';

const TOOLS = [['gcloud version', `${PKG}/bin/gcloud`], ['bq version', `${PKG}/bin/bq`], ['bq version', `${SDK}/platform/bq/bq.py`]];
const OPENSSL = '3.5.10';
const order = (version) => version.split('.').map((n) => n.padStart(6, '0')).join('.');
const PROBE = `import atexit as _a, ssl as _s, sys as _y; _a.register(lambda: open("/tmp/python-used", "w").write("\\n".join([_y.executable, _y.version, _s.OPENSSL_VERSION])))\n`;

export default async function (ctx) {
  const { assert, read, write } = ctx;
  const pinned = JSON.parse(await read(`${PKG}/package.json`)).dependencies['@ai-ecoverse/wasix-python'];
  const python = JSON.parse(await read('/node_modules/@ai-ecoverse/wasix-python/package.json')).version;
  assert.ok(inPythonRange(python, pinned), `wasix-python ${python} is here, package.json takes ${pinned}`);
  for (const [command, file] of TOOLS) {
    const source = await read(file);
    const at = Math.max(source.indexOf('\n') + 1, ...[...source.matchAll(/^from __future__ .*\n/gm)].map((m) => m.index + m[0].length));
    await write(file, source.slice(0, at) + PROBE + source.slice(at));
    try {
      await ok(ctx, `rm -f /tmp/python-used; ${command}`);
      const [executable, version, openssl] = (await read('/tmp/python-used')).split('\n');
      const said = `${command} (${file}) runs on ${executable}, Python ${version}, ${openssl}`;
      const [, number] = /^OpenSSL (\d+\.\d+\.\d+) /.exec(openssl) ?? [];
      assert.ok(number && order(number) >= order(OPENSSL), `${said}: older than OpenSSL ${OPENSSL}`);
      assert.ok(version.startsWith(`${python.split('-')[0]} `), said);
      console.log(said);
    } finally {
      await write(file, source);
    }
  }
}
