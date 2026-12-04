// posix_spawn file actions (homescoop#1302) and the environment programs get
// (slicc-env.js, homescoop#612): spawn-test, linked with the `cli` shim
// profile, on slicc-kernel's Node entry.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { createNodeKernel } from 'slicc-kernel-hosts/node'

const out = new URL('./out/', import.meta.url)
const manifest = {
  name: 'spawn-test',
  version: '0.0.0',
  slicc: { abi: 'emscripten', commands: { 'spawn-test': { glue: 'bin/spawn-test', wasm: 'bin/spawn-test.wasm' } } },
}

async function boot (options = {}) {
  const kernel = await createNodeKernel(options)
  await kernel.writeFile('/node_modules/spawn-test/package.json', JSON.stringify(manifest))
  for (const f of ['spawn-test', 'spawn-test.wasm']) {
    await kernel.writeFile(`/node_modules/spawn-test/bin/${f}`, await readFile(new URL(f, out)))
  }
  await kernel.writeFile('/tmp/.keep', '')
  return kernel
}

const show = r => `status ${r.status}\n--- stdout\n${r.stdout}\n--- stderr\n${r.stderr}`

async function cloexec (kernel, n, action) {
  const report = `/tmp/probe-${n}-${action.replace(/[^a-z0-9]/g, '-')}`
  const r = await kernel.run(['spawn-test', 'cloexec', String(n), action, '/tmp/plain', report], { cwd: '/tmp' })
  assert.equal(r.status, 0, `${n} ${action}: ${show(r)}`)
  const lines = r.stdout.trim().split('\n')
  assert.deepEqual(lines.slice(0, 3), ['spawn 0', 'watched 1', `parent fd ${n} cloexec`], `${n} ${action}: ${show(r)}`)
  assert.match(lines[3], /^kernel \[/, `${n} ${action}: ${show(r)}`)
  const child = new TextDecoder().decode(await kernel.readFile(report)).trim()
  return { sent: JSON.parse(lines[3].slice('kernel '.length)), child }
}

test('an explicit dup2(n, n) reaches the kernel apart from an untouched close-on-exec fd, for n 0, 1, 2 and 5', async () => {
  const kernel = await boot()
  await kernel.writeFile('/tmp/plain', 'plain\n')
  for (const n of [0, 1, 2, 5]) {
    const none = await cloexec(kernel, n, 'none')
    const same = await cloexec(kernel, n, `dup2:${n}`)
    assert.deepEqual(none.sent, [[0, 1, 2], []], `${n} untouched`)
    assert.deepEqual(same.sent, [[0, 1, 2], [[n, n]]], `${n} dup2(${n}, ${n})`)
    assert.notDeepEqual(none.sent, same.sent, `${n}: the kernel gets the same inputs for both`)
    if (n <= 2) {
      assert.equal(none.child, `fd ${n} open`, `${n} untouched: the 1.137.0 kernel changed`)
      assert.equal(same.child, `fd ${n} open`, `${n} dup2: the 1.137.0 kernel changed`)
    } else {
      assert.equal(none.child, `fd ${n} closed`, `${n} untouched`)
      assert.equal(same.child, `fd ${n} open`, `${n} dup2`)
    }
  }
  await kernel.terminate()
})

test('stdio file actions keep their final mapping: dup2 from another fd, close, and an action on fd 5', async () => {
  const kernel = await boot()
  await kernel.writeFile('/tmp/plain', 'plain\n')
  assert.deepEqual((await cloexec(kernel, 1, 'dup2:2')).sent, [[0, 2, 2], [[1, 2]]])
  assert.deepEqual((await cloexec(kernel, 2, 'dup2:1')).sent, [[0, 1, 1], [[2, 1]]])
  assert.deepEqual((await cloexec(kernel, 0, 'close')).sent, [[-1, 1, 2], []])
  assert.deepEqual((await cloexec(kernel, 5, 'dup2:1')).sent, [[0, 1, 2], [[5, 1]]])
  assert.deepEqual((await cloexec(kernel, 5, 'dup2:5,close')).sent, [[0, 1, 2], [[5, 5], [5, -1]]])
  await kernel.terminate()
})

test('a stdio slot is marked only when its last file action is a dup2', async () => {
  const kernel = await boot()
  await kernel.writeFile('/tmp/plain', 'plain\n')
  for (const n of [0, 1, 2]) {
    const stdio = (source) => [0, 1, 2].map((m) => (m === n ? source : m))
    assert.deepEqual((await cloexec(kernel, n, `dup2:${n},dup2:${n}`)).sent, [stdio(n), [[n, n]]], `${n} dup2 twice`)
    assert.deepEqual((await cloexec(kernel, n, `dup2:${n},close`)).sent, [stdio(-1), []], `${n} dup2 then close`)
    const opened = (await cloexec(kernel, n, `dup2:${n},open`)).sent
    assert.ok(opened[0][n] > 2, `${n} dup2 then open: ${JSON.stringify(opened)}`)
    assert.deepEqual(opened, [stdio(opened[0][n]), []], `${n} dup2 then open`)
    const redup = (await cloexec(kernel, n, `open,dup2:${n}`)).sent
    assert.ok(redup[0][n] > 2, `${n} open then dup2: ${JSON.stringify(redup)}`)
    assert.deepEqual(redup, [stdio(redup[0][n]), [[n, redup[0][n]]]], `${n} open then dup2`)
  }
  await kernel.terminate()
})

test('a file action whose open() fails returns open\'s errno: ENOENT, EACCES, ENOTDIR', async () => {
  const kernel = await boot({ users: 'enforce' })
  await kernel.users.add({ name: 'cone' })
  await kernel.writeFile('/tmp/secret', 'root only\n', { mode: 0o600 })
  await kernel.writeFile('/tmp/plain', 'x\n')
  const cases = [
    ['r', '/tmp/missing', 'fa ENOENT\n'],
    ['w', '/nonexistent/dir/out', 'fa ENOENT\n'],
    ['r', '/tmp/plain/below', 'fa ENOTDIR\n'],
    ['r', '/tmp/secret', 'fa EACCES\n'],
  ]
  for (const [mode, path, want] of cases) {
    const r = await kernel.run(['spawn-test', 'fa', mode, path], { cwd: '/tmp', user: 'cone' })
    assert.equal(r.status, 0, `${path}: ${show(r)}`)
    assert.equal(r.stdout, want, `${path}: ${show(r)}`)
  }
  const ok = await kernel.run(['spawn-test', 'fa', 'w', '/tmp/out'], { cwd: '/tmp' })
  assert.equal(ok.stdout, 'fa 0\n', show(ok))
  assert.equal(new TextDecoder().decode(await kernel.readFile('/tmp/out')), 'child ran\n')
  await kernel.terminate()
})

test('an empty environment stays empty: no web_user, /home/web_user or PATH=/', async () => {
  const kernel = await boot()
  const r = await kernel.run(['spawn-test', 'env-i'], { cwd: '/tmp' })
  assert.equal(r.status, 0, show(r))
  const env = r.stdout.trim().split('\n').filter(Boolean)
  assert.ok(!r.stdout.includes('web_user'), show(r))
  for (const name of ['HOME', 'USER', 'LOGNAME', 'PATH', 'PWD', 'LANG', '_']) {
    assert.ok(!env.some(e => e.startsWith(`${name}=`)), `${name} set: ${show(r)}`)
  }
  const given = await kernel.run(['spawn-test', 'env'], { cwd: '/tmp', env: { HOME: '/root', FOO: 'bar' } })
  const lines = given.stdout.split('\n')
  assert.ok(lines.includes('HOME=/root') && lines.includes('FOO=bar'), show(given))
  assert.ok(lines.some(e => e.startsWith('PATH=') && e !== 'PATH=/'), show(given))
  await kernel.terminate()
})
