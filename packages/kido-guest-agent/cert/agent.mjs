// node packages/kido-guest-agent/cert/agent.mjs --tarball <package.tgz | npm spec>
// The package's agent and GSS stub in kido's Darwin guest, as slicc-darwin
// uses them: @ai-ecoverse/wasm-kido cold-boots @ai-ecoverse/kido-darwin
// (cert/meta.json peers: this run's builds, else npm), the guest fetches the
// agent with netcat and starts it, and the agent runs programs over its
// protocol: stdout, stderr and the exit status, stdin, a signal, uploads,
// and stunnel's static curl for macOS (it links GSS.framework), which runs
// only once lib/GSS is uploaded to the framework's path.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { problems } from '../check-macho.mjs';
import { kido } from '../../kido-darwin/cert/lib/kido.mjs';
import { arg, assetsIn, manifestOf, peer, unpack, wasmIn } from '../../kido-darwin/cert/lib/peers.mjs';

const CURL = {
  url: 'https://github.com/stunnel/static-curl/releases/download/8.23.0-1/curl-macos-arm64-8.23.0-1.tar.xz',
  tarball: 'dea0ecfa234f1c79f1473e19b73769a25ce517644cd1908eec7d530c419886d2',
  binary: '86a92973fb5fab66f6ec3a9139c58459b56a030d0ff25e015665a83199c7beb2',
};
const BOOT = ['boot.slicc-darwin.invalid', 1];
const AGENT = ['agent.slicc-darwin.invalid', 2];
const T = { HELLO: 1, STDIN: 2, STDIN_EOF: 3, SIGNAL: 5, STARTED: 16, STDOUT: 17, STDERR: 18, EXITED: 19, FAILED: 20, FILE_BEGIN: 32, FILE_DATA: 33, FILE_END: 34, FILED: 35, FILE_ACK: 36, READY: 48 };
const AGENT_PATH = '/var/slicc/slicc-darwin-agent';
const sha = (b) => createHash('sha256').update(b).digest('hex');
const enc = new TextEncoder();
const dec = new TextDecoder();

const pkg = unpack(arg('--tarball') ?? 'package/', 'kido-guest-agent');
const darwin = manifestOf(pkg).slicc.darwin;
const agent = readFileSync(join(pkg, darwin.agent));
const gss = readFileSync(join(pkg, darwin.frameworks.GSS.file));
for (const [f, b] of [[darwin.agent, agent], [darwin.frameworks.GSS.file, gss]]) assert.deepEqual(problems(b).problems, [], f);
for (const line of readFileSync(join(pkg, 'SHA256SUMS'), 'utf8').trim().split('\n')) {
  const [sum, file] = line.split(/\s+/);
  assert.equal(sha(readFileSync(join(pkg, file))), sum, `SHA256SUMS: ${file}`);
}

const scratch = mkdtempSync(join(tmpdir(), 'homescoop-kido-curl-'));
execFileSync('curl', ['-fsSL', '--retry', '5', '--retry-all-errors', '-o', join(scratch, 'curl.tar.xz'), CURL.url]);
assert.equal(sha(readFileSync(join(scratch, 'curl.tar.xz'))), CURL.tarball, CURL.url);
execFileSync('tar', ['-xJf', 'curl.tar.xz', 'curl'], { cwd: scratch });
const curl = readFileSync(join(scratch, 'curl'));
assert.equal(sha(curl), CURL.binary, 'curl-macos');

const frame = (type, body = '') => {
  const b = typeof body === 'string' ? enc.encode(body) : body;
  const out = new Uint8Array(5 + b.byteLength);
  out[0] = type;
  new DataView(out.buffer).setUint32(1, b.byteLength);
  out.set(b, 5);
  return out;
};
const spare = [];
const vm = await kido({
  wasm: wasmIn(peer('kido')),
  assets: assetsIn(peer('kido-darwin')),
  connect(host, port, stream) {
    if (host === BOOT[0] && port === BOOT[1]) {
      stream.write(agent);
      stream.end();
      return true;
    }
    if (host !== AGENT[0] || port !== AGENT[1]) return false;
    let buf = new Uint8Array();
    stream.frames = [];
    stream.ondata = (d) => {
      const n = new Uint8Array(buf.byteLength + d.byteLength);
      n.set(buf);
      n.set(d, buf.byteLength);
      buf = n;
      while (buf.byteLength >= 5) {
        const len = new DataView(buf.buffer, buf.byteOffset).getUint32(1);
        if (buf.byteLength < 5 + len) break;
        stream.frames.push({ type: buf[0], text: dec.decode(buf.subarray(5, 5 + len)) });
        buf = buf.slice(5 + len);
      }
    };
    spare.push(stream);
    return true;
  },
});
const started = performance.now();
await vm.ready();
await vm.setup();
const fetched = await vm.shell(`mkdir -p /var/slicc && netcat ${BOOT.join(' ')} </dev/null >${AGENT_PATH}.part; wc -c <${AGENT_PATH}.part`);
assert.equal(Number(fetched.output.trim()), agent.byteLength, 'the guest fetched the whole agent');
const launched = await vm.shell(`chmod 755 ${AGENT_PATH}.part && mv ${AGENT_PATH}.part ${AGENT_PATH} && ${AGENT_PATH} ${AGENT.join(' ')}`);
assert.equal(launched.code, 0, `the agent starts: ${launched.output}`);
console.log(`agent: up after ${Math.round(performance.now() - started)} ms`);

const hello = (cwd, file, argv, env = ['PATH=/usr/bin:/bin']) => frame(T.HELLO, `${[cwd, file, String(argv.length), ...argv, String(env.length), ...env].join('\0')}\0`);
const upload = (path, bytes, mode = '755') => {
  const out = [frame(T.FILE_BEGIN, `${path}\0${mode}`)];
  for (let at = 0; at < bytes.byteLength; at += 65536) out.push(frame(T.FILE_DATA, bytes.subarray(at, at + 65536)));
  out.push(frame(T.FILE_END));
  return out;
};
const session = async (frames, { after = () => [] } = {}) => {
  await vm.until(() => spare.some((s) => s.frames.some((f) => f.type === T.READY)), { label: 'the agent READY' });
  const s = spare.splice(spare.findIndex((x) => x.frames.some((f) => f.type === T.READY)), 1)[0];
  for (const f of frames) s.write(f);
  await vm.until(() => s.frames.some((f) => f.type === T.STARTED || f.type === T.FAILED), { label: 'STARTED', insns: 2e10 });
  for (const f of after()) s.write(f);
  await vm.until(() => s.frames.some((f) => f.type === T.EXITED || f.type === T.FAILED), { label: 'EXITED', insns: 2e10 });
  const of = (type) => s.frames.filter((f) => f.type === type).map((f) => f.text).join('');
  return { stdout: of(T.STDOUT), stderr: of(T.STDERR), exited: of(T.EXITED), failed: of(T.FAILED), filed: s.frames.filter((f) => f.type === T.FILED).map((f) => f.text) };
};

let r = await session([hello('/tmp/kido-cert', '/bin/sh', ['sh', '-c', 'echo out $(uname -m) $(pwd); echo err >&2; exit 3']), frame(T.STDIN_EOF)]);
assert.deepEqual([r.stdout, r.stderr, r.exited], ['out arm64 /private/tmp/kido-cert\n', 'err\n', 'code 3']);
r = await session([hello('/', '/bin/cat', ['cat']), frame(T.STDIN, 'piped '), frame(T.STDIN, 'in\n'), frame(T.STDIN_EOF)]);
assert.deepEqual([r.stdout, r.exited], ['piped in\n', 'code 0']);
r = await session([hello('/', '/bin/sleep', ['sleep', '60'])], { after: () => [frame(T.SIGNAL, '15')] });
assert.equal(r.exited, 'signal 15');
r = await session([...upload('/var/slicc/cache/curl-macos', curl), hello('/', '/var/slicc/cache/curl-macos', ['curl', '--version']), frame(T.STDIN_EOF)]);
assert.deepEqual(r.filed, ['/var/slicc/cache/curl-macos']);
assert.notEqual(r.exited, 'code 0', 'NEGATIVE: without lib/GSS, curl-macos does not run');
console.log(`curl-macos without GSS: ${r.exited} ${r.stderr.split('\n')[0]}`);
r = await session([...upload(darwin.frameworks.GSS.path, gss), hello('/', '/var/slicc/cache/curl-macos', ['curl', '--version']), frame(T.STDIN_EOF)]);
assert.deepEqual(r.filed, [darwin.frameworks.GSS.path]);
assert.equal(r.exited, 'code 0', r.stderr);
assert.match(r.stdout, /^curl 8\.23\.0 /);
console.log(`curl-macos with GSS: ${r.stdout.split('\n')[0]}`);
writeFileSync(join(scratch, 'console.log'), vm.console());
console.log(`kido-guest-agent: PASS (${Math.round(performance.now() - started)} ms)`);
process.exit(0);
