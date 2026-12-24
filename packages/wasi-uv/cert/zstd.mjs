import { crc32, zstdCompressSync } from 'node:zlib';
import { esc, olderThan, pythonUnderTest } from './lib/version.mjs';

const CRASH = /panicked|wasm trap|unreachable|RuntimeError/;
export const FIXED = { crate: '2.1.2', zstd: '1.6.0' };
export const PORT = 18767;
export const TEXT = 'a line that zstd makes smaller\n'.repeat(3000);

export function zip (files) {
  const local = [];
  const central = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text);
    const packed = zstdCompressSync(data);
    const path = Buffer.from(name);
    const fields = Buffer.alloc(26);
    fields.writeUInt16LE(63, 0);
    fields.writeUInt16LE(93, 4);
    fields.writeUInt16LE(0x5c21, 8);
    fields.writeUInt32LE(crc32(data), 10);
    fields.writeUInt32LE(packed.length, 14);
    fields.writeUInt32LE(data.length, 18);
    fields.writeUInt16LE(path.length, 22);
    const entry = Buffer.concat([Buffer.from('PK\x03\x04'), fields, path, packed]);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE((0o100644 << 16) >>> 0, 6);
    tail.writeUInt32LE(offset, 10);
    central.push(Buffer.concat([Buffer.from('PK\x01\x02'), Buffer.from([63, 3]), fields, tail, path]));
    local.push(entry);
    offset += entry.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(18);
  end.writeUInt16LE(central.length, 4);
  end.writeUInt16LE(central.length, 6);
  end.writeUInt32LE(directory.length, 8);
  end.writeUInt32LE(offset, 12);
  return Buffer.concat([...local, directory, Buffer.from('PK\x05\x06'), end]);
}

export function tar (files) {
  const parts = [];
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text);
    const head = Buffer.alloc(512);
    head.write(name, 0);
    head.write('0000644\0', 100);
    head.write('0000000\0', 108);
    head.write('0000000\0', 116);
    head.write(`${data.length.toString(8).padStart(11, '0')}\0`, 124);
    head.write('15000000000\0', 136);
    head.write('        ', 148);
    head.write('0', 156);
    head.write('ustar\x0000', 257);
    const sum = head.reduce((a, b) => a + b, 0);
    head.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
    parts.push(head, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  return Buffer.concat([...parts, Buffer.alloc(1024)]);
}

export function wheel (name) {
  const info = `${name}-1.0.dist-info`;
  const files = {
    [`${name}/__init__.py`]: `NAME = '${name}'\n`,
    [`${name}/text.txt`]: TEXT,
    [`${info}/METADATA`]: `Metadata-Version: 2.1\nName: ${name}\nVersion: 1.0\n`,
    [`${info}/WHEEL`]: 'Wheel-Version: 1.0\nRoot-Is-Purelib: true\nTag: py3-none-any\n',
  };
  files[`${info}/RECORD`] = [...Object.keys(files), `${info}/RECORD`].map((f) => `${f},,\n`).join('');
  return zip(files);
}

const BACKEND = [
  'import os, zipfile',
  'def build_wheel(directory, config_settings=None, metadata_directory=None):',
  "    info = 'zsdist-1.0.dist-info'",
  "    files = {'zsdist/__init__.py': \"NAME = 'zsdist'\\n\", 'zsdist/text.txt': open('text.txt').read(),",
  "        f'{info}/METADATA': 'Metadata-Version: 2.1\\nName: zsdist\\nVersion: 1.0\\n',",
  "        f'{info}/WHEEL': 'Wheel-Version: 1.0\\nRoot-Is-Purelib: true\\nTag: py3-none-any\\n'}",
  "    files[f'{info}/RECORD'] = ''.join(f'{f},,\\n' for f in [*files, f'{info}/RECORD'])",
  "    with zipfile.ZipFile(os.path.join(directory, 'zsdist-1.0-py3-none-any.whl'), 'w') as z:",
  '        for name, text in files.items():',
  '            z.writestr(name, text)',
  "    return 'zsdist-1.0-py3-none-any.whl'",
  '',
].join('\n');

export const sdist = () => zstdCompressSync(tar({
  'zsdist-1.0/PKG-INFO': 'Metadata-Version: 2.1\nName: zsdist\nVersion: 1.0\n',
  'zsdist-1.0/pyproject.toml': '[build-system]\nrequires = []\nbuild-backend = "backend"\nbackend-path = ["."]\n',
  'zsdist-1.0/backend.py': BACKEND,
  'zsdist-1.0/text.txt': TEXT,
}));

export const PAGE = `<!DOCTYPE html>\n<html><body>\n<a href="/zindex-1.0-py3-none-any.whl">zindex-1.0-py3-none-any.whl</a>\n${'<!-- filler -->\n'.repeat(500)}</body></html>\n`;

export const SERVE = [
  'import http.server',
  'class H(http.server.BaseHTTPRequestHandler):',
  '    def do_GET(self):',
  "        page = self.path == '/simple/zindex/'",
  "        encoded = page and 'zstd' in self.headers.get('Accept-Encoding', '')",
  "        body = open('page.zst', 'rb').read() if encoded else open('.' + self.path, 'rb').read()",
  '        self.send_response(200)',
  "        self.send_header('Content-Type', 'text/html' if page else 'application/octet-stream')",
  "        if encoded: self.send_header('Content-Encoding', 'zstd')",
  "        self.send_header('Content-Length', str(len(body)))",
  '        self.end_headers()',
  "        if self.command == 'HEAD': return",
  '        self.wfile.write(body)',
  "        with open('served.log', 'a') as f: print(self.path, 'zstd' if encoded else 'plain', file=f)",
  '    do_HEAD = do_GET',
  '    def log_message(self, *args): pass',
  `http.server.ThreadingHTTPServer(('127.0.0.1', ${PORT}), H).serve_forever()`,
  '',
].join('\n');

export const LINKED = "import re\nprint(*sorted(set(re.findall(rb'zstd-sys-([0-9.]+)\\+zstd\\.([0-9.]+)', open('/node_modules/@ai-ecoverse/wasi-uv/bin/uv.wasm', 'rb').read()))), sep='\\n')\n";

const show = (script, r) => `${script}: rc=${r.status}\nstdout=${r.stdout}\nstderr=${r.stderr}`;

export function checkBuilt (assert, script, r) {
  assert.doesNotMatch(r.stderr, CRASH, `${show(script, r)}\nuv's own output, not a crash`);
  assert.equal(r.status, 0, show(script, r));
  assert.match(r.stderr, /^Successfully built (?:\S*\/)?zsdist-1\.0-py3-none-any\.whl$/m, `${show(script, r)}\nuv builds a wheel from the .tar.zst`);
}

export function checkInstalled (assert, script, r, name) {
  assert.doesNotMatch(r.stderr, CRASH, `${show(script, r)}\nuv's own output, not a crash`);
  assert.equal(r.status, 0, show(script, r));
  assert.match(r.stderr, new RegExp(`^ \\+ ${name}==1\\.0(?: |$)`, 'm'), `${show(script, r)}\nuv installs ${name}`);
}

export function checkServed (assert, log) {
  const lines = log.trim().split('\n');
  assert.ok(lines.includes('/simple/zindex/ zstd'), `uv asked for the index page and got it with Content-Encoding: zstd: ${log}`);
  assert.ok(lines.includes('/zindex-1.0-py3-none-any.whl plain'), `uv downloaded the wheel: ${log}`);
}

export function checkPythons (assert, script, r, minor) {
  assert.doesNotMatch(r.stderr, CRASH, `${show(script, r)}\nuv's own output, not a crash`);
  assert.equal(r.status, 0, show(script, r));
  const keys = JSON.parse(r.stdout).map((p) => p.key);
  assert.ok(keys.length > 500 && keys.some((k) => new RegExp(`^cpython-${esc(minor)}\\.\\d+-linux-\\w+-gnu$`).test(k)), `${script}: uv reads its built-in list of Python downloads: ${keys.length} entries, ${keys.slice(0, 3)}`);
}

export function checkLinked (assert, r) {
  assert.equal(r.status, 0, show('the zstd-sys that uv.wasm links', r));
  const found = [...r.stdout.matchAll(/\(b'([0-9.]+)', b'([0-9.]+)'\)/g)].map(([, crate, zstd]) => ({ crate, zstd }));
  assert.equal(found.length, 1, `uv.wasm names one zstd-sys: ${r.stdout}`);
  const [{ crate, zstd }] = found;
  assert.ok(!olderThan(crate, FIXED.crate) && !olderThan(zstd, FIXED.zstd), `uv.wasm links zstd-sys ${crate} with zstd ${zstd}; zstd-sys ${FIXED.crate} fixes RUSTSEC-2026-0410 and zstd ${FIXED.zstd} fixes CVE-2026-124851`);
}

export default async function (ctx) {
  const { run, write, read, assert } = ctx;
  const { minor } = await pythonUnderTest(read);
  const sh = (script) => {
    console.log(`wasi-uv: /home/uvz$ ${script}`);
    return run(['bash', '-c', `unset VIRTUAL_ENV CONDA_PREFIX UV_CACHE_DIR; ${script}`], { cwd: '/home/uvz', env: { UV_CONFIG_FILE: '/home/uvz.toml' } });
  };
  const ok = async (script) => {
    const r = await sh(script);
    assert.equal(r.status, 0, show(script, r));
    return r;
  };

  assert.equal((await run(['mkdir', '-p', '/home/uvz'], { cwd: '/home' })).status, 0);
  await write('/home/uvz.toml', '');
  await write('/home/uvz/zwheel-1.0-py3-none-any.whl', wheel('zwheel'));
  await write('/home/uvz/zindex-1.0-py3-none-any.whl', wheel('zindex'));
  await write('/home/uvz/zsdist-1.0.tar.zst', sdist());
  await write('/home/uvz/page.zst', zstdCompressSync(Buffer.from(PAGE)));
  await write('/home/uvz/serve.py', SERVE);
  await write('/home/uvz/linked.py', LINKED);
  await ok('uv venv -q v');

  const build = 'uv build --python v --no-index --wheel --out-dir . ./zsdist-1.0.tar.zst';
  checkBuilt(assert, build, await sh(build));
  for (const [name, file] of [['zwheel', 'zwheel-1.0-py3-none-any.whl'], ['zsdist', 'zsdist-1.0-py3-none-any.whl']]) {
    const install = `uv pip install --python v --no-index ./${file}`;
    checkInstalled(assert, install, await sh(install), name);
  }

  await ok(`(python3 serve.py > serve.log 2>&1 < /dev/null & echo $! > serve.pid); for i in $(seq 1 100); do python3 -c 'import socket; socket.create_connection(("127.0.0.1", ${PORT}), 1)' 2>/dev/null && exit 0; sleep 0.2; done; cat serve.log; exit 1`);
  try {
    const install = `uv pip install --python v --index-url http://127.0.0.1:${PORT}/simple zindex`;
    checkInstalled(assert, install, await sh(install), 'zindex');
    checkServed(assert, (await ok('cat served.log')).stdout);
  } finally {
    await sh('kill $(cat serve.pid)');
  }

  const same = await ok(`v/bin/python -c 'import zwheel, zsdist, zindex; print(*(m.NAME + " " + str(len(open(m.__path__[0] + "/text.txt").read())) for m in (zwheel, zsdist, zindex)))'`);
  assert.equal(same.stdout, `${['zwheel', 'zsdist', 'zindex'].map((n) => `${n} ${TEXT.length}`).join(' ')}\n`, 'the files are whole');

  const pythons = 'uv python list --all-platforms --all-versions --output-format json';
  checkPythons(assert, pythons, await sh(pythons), minor);
  checkLinked(assert, await sh('python3 linked.py'));
  console.log('zstd: uv installs a wheel and builds an sdist packed with zstd, reads an index page sent with zstd and its own list of Python downloads, and links a zstd without the known problems');
}
