import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { startRegistry } from '../fixtures/registry.mjs'
import { report, traceInstall } from '../host-trace.mjs'

const SHARDS = 256
const FIXED = 10

const lines = (count, seed) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`lib/d${i % 40}/f${i}.js`, `module.exports = '${seed} ${i}'\n`]))

const INSTALLS = {
  small: { tiny: { 'index.js': 'module.exports = 1\n' } },
  large: {
    ...Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`dep${i}`, lines(10, `dep${i}`)])),
    huge: lines(1200, 'huge'),
    blob: { 'blob.bin': randomBytes(8 * 1024 * 1024) },
  },
}

for (const [size, packages] of Object.entries(INSTALLS)) {
  test(`host calls of a ${size} install: one per file and per request, none per byte (homescoop#2641)`, async t => {
    const registry = await startRegistry({ name: 'host.slicc.internal' })
    t.after(() => registry.close())
    for (const [name, files] of Object.entries(packages)) registry.add(name, '1.0.0', {}, files)
    const names = Object.keys(packages)
    const files = Object.values(packages).reduce((sum, contents) => sum + Object.keys(contents).length + 1, 0)
    const bytes = Object.values(packages).flatMap(Object.values).reduce((sum, content) => sum + content.length, 0)
    const trace = await traceInstall({
      files: { 'package.json': JSON.stringify({ name: 'app', version: '1.0.0', dependencies: Object.fromEntries(names.map(name => [name, '1.0.0'])) }) },
      args: ['--registry', registry.base],
      hostLoopback: [Number(new URL(registry.base).port)],
    })
    console.log(report(`${size}: ${names.length} packages, ${files} files, ${bytes} bytes, ${registry.requests.length} requests`, trace))
    assert.equal(trace.result.status, 0, `${trace.result.stdout}${trace.result.stderr}`)

    const { calls } = trace
    const atMost = (key, limit) => assert.ok(calls[key] > 0 && calls[key] <= limit, `${key}: ${calls[key]} calls, expected 1 to ${limit}`)
    assert.equal(calls['pnpm_fs.copy_file'], files)
    assert.equal(calls['pnpm_host.operation_start network.request'], registry.requests.length)
    atMost('pnpm_fs.create_new', files + FIXED)
    atMost('pnpm_fs.umask', files + FIXED)
    atMost('pnpm_fs.fmode', SHARDS + FIXED)
    atMost('pnpm_fs.lmode', SHARDS + FIXED)
    atMost('pnpm_host.operation_start stream.read', 2 * registry.requests.length + bytes / 4096 + FIXED)
    const operations = Object.entries(calls).filter(([key]) => key.startsWith('pnpm_host.operation_start ')).reduce((sum, [, count]) => sum + count, 0)
    for (const name of ['response_len', 'response_read', 'operation_cancel']) atMost(`pnpm_host.${name}`, operations)
    atMost('pnpm_host.response_binary_read', calls['pnpm_host.operation_start stream.read'])
    assert.deepEqual(Object.keys(calls).filter(key => key.startsWith('ctx.fs.readFile')), [], 'no read of a file that is not there (homescoop#2833)')
  })
}
