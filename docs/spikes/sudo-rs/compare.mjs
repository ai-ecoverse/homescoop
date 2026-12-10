// An ephemeral in-memory kernel, no host sudo, no shell interpolation.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createNodeKernel } from '@ai-ecoverse/slicc-kernel/node';

const wasm = await readFile(process.argv[2]);
const ok = '/usr/local/bin/ok';
const file = '/tmp/probe.sudoers';
const user = 'cone';
const kernel = await createNodeKernel({ users: 'enforce' });
const run = (argv) => kernel.run(argv, { user, cwd: '/tmp' });
try {
  await kernel.users.add({ name: user });
  const pkg = '/node_modules/policy-probe';
  await kernel.writeFile(`${pkg}/probe.wasm`, wasm);
  await kernel.writeFile(`${pkg}/package.json`, JSON.stringify({ name: 'policy-probe', version: '0.0.0',
    slicc: { abi: 'wasi', commands: { 'policy-probe': { wasm: 'probe.wasm', preopenRoot: true } } } }));
  // (module (memory (export "memory") 1) (func (export "_start")))
  const noop = Buffer.from('0061736d01000000010401600000030201000503010001071302066d656d6f72790200065f737461727400000a040102000b', 'hex');
  for (const path of [ok, '/sbin/fsck.demo']) await kernel.writeFile(path, noop, { mode: 0o755 });
  await kernel.writeFile('/etc/sudoers', '# only the test rule applies\n', { mode: 0o440 });
  for (const [rule, argv, rust, kernelDecision] of [
    [`${ok} list *`, [ok, 'list', 'one', 'two'], 'allow', 'allow'],
    [`${ok} list *`, [ok, 'list'], 'allow', 'allow'],
    [`${ok} *`, [ok], 'allow', 'allow'],
    [`${ok} /tmp/m-*.md`, [ok, '/tmp/m-a.md'], 'invalid', 'allow'],
    [`${ok} /tmp/m-*.md`, [ok, '/tmp/m-a.md', 'b.md'], 'invalid', 'deny'],
    [`${ok} ?`, [ok, '?'], 'invalid', 'allow'],
    [`${ok} ?`, [ok, 'a'], 'invalid', 'deny'],
    [`${ok} [ab]`, [ok, '[ab]'], 'allow', 'allow'],
    [`${ok} [ab]`, [ok, 'a'], 'deny', 'deny'],
    [`${ok} ""`, [ok], 'allow', 'allow'],
    [`${ok} ""`, [ok, ''], 'deny', 'deny'],
    [`${ok} ""`, [ok, 'x'], 'deny', 'deny'],
    [ok, [ok], 'allow', 'allow'],
    [ok, [ok, 'x'], 'allow', 'allow'],
    ['/sbin/fsck*', ['/sbin/fsck.demo'], 'allow', 'invalid'],
  ]) {
    const line = `${user} ALL=(root) NOPASSWD: ${rule}\n`;
    await kernel.writeFile(file, line, { mode: 0o644 });
    await kernel.writeFile('/etc/sudoers.d/probe', line, { mode: 0o440 });
    const p = await run(['policy-probe', file, user, ...argv]);
    const v = await run(['visudo', '-c', '-f', file]);
    const s = await run(['sudo', '-n', ...argv]);
    const output = (r) => [r.status, r.stdout.trim(), r.stderr.trim()];
    console.log(JSON.stringify({ rule, argv, probe: output(p), visudo: output(v), sudo: output(s) }));
    assert.equal(p.stdout.trim(), rust);
    assert.equal(p.status, { allow: 0, deny: 1, invalid: 2 }[rust]);
    assert.equal(v.status, kernelDecision === 'invalid' ? 1 : 0, v.stderr);
    assert.equal(s.status, kernelDecision === 'allow' ? 0 : 1, s.stderr);
    if (s.status !== 0) assert.match(s.stderr, /is not allowed to run/);
  }
} finally {
  await kernel.terminate();
}
