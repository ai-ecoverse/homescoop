// wasix-command and wasix-net's sockets inside the kernel: spawn, pipes,
// wait / kill, a detached child, and loopback TCP and HTTP between
// processes.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { kernelWithSelftest, output, poll, readText } from './harness.mjs'

test('spawn: exit codes, pipes, stdin, env, cwd, files, try_wait and kill', async () => {
  const kernel = await kernelWithSelftest()
  try {
    const result = await kernel.run(['wasix-selftest', 'spawn'], { cwd: '/tmp' })
    assert.equal(result.status, 0, output(result))
    const lines = result.stdout.trim().split('\n')
    assert.ok(lines.every(l => l.startsWith('ok ')), output(result))
    assert.equal(lines.length, 20, output(result))
  } finally {
    kernel.terminate()
  }
})

test('sleep-reap: std::thread::sleep while a child exits, 20 rounds (homescoop#1255, slicc-kernel#1291)', async () => {
  const kernel = await kernelWithSelftest()
  try {
    const result = await kernel.run(['wasix-selftest', 'sleep-reap', '20'], { cwd: '/tmp' })
    assert.equal(result.status, 0, output(result))
    assert.equal(result.stdout, 'ok 20 sleeps while a child exits\n', output(result))
    assert.equal(result.stderr, '', output(result))
  } finally {
    kernel.terminate()
  }
})

test('loopback: TCP and HTTP between a process and its child', async () => {
  const kernel = await kernelWithSelftest()
  try {
    const result = await kernel.run(['wasix-selftest', 'loopback'], { cwd: '/tmp' })
    assert.equal(result.status, 0, output(result))
    assert.match(result.stdout, /^ok HTTP over loopback$/m, output(result))
  } finally {
    kernel.terminate()
  }
})

test('a detached child outlives its parent and answers a probe by pid', async () => {
  const kernel = await kernelWithSelftest()
  try {
    const result = await kernel.run(['wasix-selftest', 'detach', '/tmp/detached'], { cwd: '/tmp' })
    assert.equal(result.status, 0, output(result))
    const pid = result.stdout.match(/^detached (\d+)$/m)?.[1]
    assert.ok(pid, output(result))
    const alive = await kernel.run(['wasix-selftest', 'probe', pid], { cwd: '/tmp' })
    assert.equal(alive.status, 0, `the detached child ${pid} is not running: ${output(alive)}`)
    const text = await poll(() => readText(kernel, '/tmp/detached'), t => t === 'alive\n')
    assert.equal(text, 'alive\n', 'the detached child never wrote its file')
    // Once it has exited, the pid no longer answers (a stale pid file is
    // detectable).
    const gone = await poll(() => kernel.run(['wasix-selftest', 'probe', pid], { cwd: '/tmp' }), r => r?.status === 1, { tries: 50 })
    assert.equal(gone.status, 1, `the exited child ${pid} still answers a probe: ${output(gone)}`)
  } finally {
    kernel.terminate()
  }
})

test('a detached child read between creating and writing its file is waited for (homescoop#2527)', async () => {
  const kernel = await kernelWithSelftest()
  try {
    const result = await kernel.run(['wasix-selftest', 'detach', '/tmp/half-written', '2000'], { cwd: '/tmp' })
    assert.equal(result.status, 0, output(result))
    const first = await poll(() => readText(kernel, '/tmp/half-written'), t => t !== undefined)
    assert.equal(first, '', 'the first read did not land between the create and the write')
    const text = await poll(() => readText(kernel, '/tmp/half-written'), t => t === 'alive\n')
    assert.equal(text, 'alive\n', 'the detached child never finished writing its file')
  } finally {
    kernel.terminate()
  }
})
