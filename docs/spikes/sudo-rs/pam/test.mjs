// Non-authoritative test endpoint. Never call kernel.sudoRun or start a child
// on the strength of a PAM result. No application code changes its uid.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { attachKernel, createNodeKernel } from '@ai-ecoverse/slicc-kernel/node';

const wasm = await readFile(process.argv[2]);
async function install(kernel) {
  const pkg = '/node_modules/pam-probe';
  await kernel.writeFile(`${pkg}/main.wasm`, wasm);
  await kernel.writeFile(`${pkg}/package.json`, JSON.stringify({ name: 'pam-probe', version: '0.0.0',
    slicc: { abi: 'wasi', commands: { 'pam-probe': { wasm: 'main.wasm', preopenRoot: true } } } }));
}
const cases = [
  ['once', () => 'once', 0, 'PAM session OK (no exec)'],
  ['deny', () => 'deny', 1, 'PermissionDenied'],
  ['empty', () => '', 1, 'AuthInfoUnavailable'],
  ['trailing bytes', () => 'once!', 1, 'AuthInfoUnavailable'],
  ['oversize', () => 'once'.repeat(50), 1, 'AuthInfoUnavailable'],
  ['always (unsupported)', () => 'always', 1, 'AuthInfoUnavailable'],
  ['dismissed', () => { throw new DOMException('dismissed', 'NotAllowedError'); }, 1, 'AuthInfoUnavailable'],
  ['hook absent', undefined, 1, 'AuthInfoUnavailable'],
  ['root-only kind', () => 'once', 1, 'AuthInfoUnavailable'],
  ['wrong PAM user', () => 'once', 1, 'UserUnknown'],
  ['root refused', () => 'once', 1, 'PermissionDenied'],
];
for (const [name, answer, wantStatus, wantMessage] of cases) {
  const stamps = [];
  let sudoHookCalls = 0;
  const kernel = await createNodeKernel({ users: 'enforce', approve: () => { sudoHookCalls++; return 'deny'; },
    requests: answer && {
      kinds: { 'pam.probe': name === 'root-only kind' ? { session: false } : { users: ['cone'], session: false } },
      async handle({ stamp }) { stamps.push(stamp); return answer(); },
    },
  });
  try {
    const { uid, gid } = await kernel.users.add({ name: 'cone' });
    const user = name === 'wrong PAM user' ? 'other' : name === 'root refused' ? 'root' : 'cone';
    if (user === 'other') await kernel.users.add({ name: user });
    await install(kernel);
    const r = await kernel.run(['pam-probe'], { cwd: '/', user });
    console.log(JSON.stringify({ name, status: r.status, stdout: r.stdout.trim(), stderr: r.stderr.trim(), stamps, sudoHookCalls }));
    assert.equal(r.status, wantStatus);
    assert.ok((r.status ? r.stderr : r.stdout).includes(wantMessage), wantMessage);
    assert.equal(stamps.length, ['hook absent', 'root-only kind', 'wrong PAM user', 'root refused'].includes(name) ? 0 : 1);
    for (const s of stamps) {
      assert.equal(s.users, 'enforce'); assert.equal(s.uid, uid); assert.equal(s.gid, gid);
      assert.equal(s.kind, 'pam.probe'); assert.ok(s.pid > 0);
    }
    assert.equal(sudoHookCalls, 0);
  } finally { kernel.terminate(); }
}

// Interrupt an outstanding request after the handler sees the stamped pid.
// SIGTERM, not SIGINT: upstream masks SIGINT/SIGQUIT during authenticate.
const started = Promise.withResolvers();
const aborted = Promise.withResolvers();
const kernel = await createNodeKernel({ users: 'enforce', requests: {
  kinds: { 'pam.probe': { users: ['cone'], session: false } },
  async handle({ stamp, signal }) {
    const pending = new Promise((_, reject) => signal.addEventListener('abort', () => {
      aborted.resolve(true); reject(signal.reason);
    }, { once: true }));
    started.resolve(stamp.pid);
    return pending;
  },
} });
const client = await attachKernel(await kernel.connect());
try {
  await kernel.users.add({ name: 'cone' });
  await install(kernel);
  const run = kernel.run(['pam-probe'], { cwd: '/', user: 'cone' });
  await client.kill(await started.promise, 'SIGTERM');
  const r = await run;
  const sawAbort = await aborted.promise;
  assert.equal(r.status, 143);
  assert.equal(r.stdout, '');
  console.log(JSON.stringify({ name: 'SIGTERM while waiting', status: r.status, hostSignalAborted: sawAbort }));
} finally { await client.close(); kernel.terminate(); }
