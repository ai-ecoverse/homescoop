import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createNodeKernel, nodeTransport } from 'slicc-kernel-trace/node'
import { startRegistry } from '../fixtures/registry.mjs'

const PACKAGE = fileURLToPath(new URL('../../package/', import.meta.url))
const HOME = '/node_modules/@ai-ecoverse/wasi-pnpm'
const PROTECT = { paths: ['/node_modules', '/opt/agent', '/opt/tailscale', '/opt/slicc', '/os'], writers: ['bios-installer'] }

async function rootWithPnpm () {
  const kernel = await createNodeKernel()
  for (const entry of await readdir(PACKAGE, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const file = join(entry.parentPath, entry.name)
    await kernel.writeFile(`${HOME}/${relative(PACKAGE, file)}`, await readFile(file))
  }
  await kernel.writeFile('/home/ws/pnpm-workspace.yaml', 'packages: ["."]\n')
  await kernel.writeFile('/home/ws/package.json', '{"name":"ws","version":"1.0.0"}')
  await kernel.writeFile('/home/new/README', 'no package.json here\n')
  const { root } = kernel
  await kernel.terminate()
  return root
}

async function namesIn (root, path) {
  let directory = root
  for (const part of path.split('/').filter(Boolean)) directory = await directory.getDirectoryHandle(part)
  const names = []
  for await (const name of directory.keys()) names.push(name)
  return names.sort()
}

test('pnpm -C installs in the new folder while /node_modules is protected', async () => {
  const registry = await startRegistry({ name: 'host.slicc.internal' })
  registry.add('tiny-b', '1.2.0', { main: 'index.js' }, { 'index.js': 'module.exports = "b"\n' })
  const root = await rootWithPnpm()
  const before = { ws: await namesIn(root, '/home/ws'), modules: await namesIn(root, '/node_modules') }
  const kernel = await createNodeKernel({ root, protect: PROTECT, network: { transport: nodeTransport({ hostLoopback: [Number(new URL(registry.base).port)] }) } })
  try {
    await assert.rejects(kernel.writeFile('/node_modules/x', ''), { code: 'EROFS' })
    for (const args of [['add', 'tiny-b'], ['install'], ['prune'], ['dedupe']]) {
      const result = await kernel.run(['pnpm', '-C', '/home/new', ...args, '--registry', registry.base], { cwd: '/home/ws' })
      assert.equal(result.status, 0, `pnpm -C /home/new ${args.join(' ')}: ${result.stdout}${result.stderr}`)
      assert.equal(new TextDecoder().decode(await kernel.readFile('/home/new/node_modules/tiny-b/index.js')), 'module.exports = "b"\n')
    }
    assert.deepEqual(JSON.parse(new TextDecoder().decode(await kernel.readFile('/home/new/package.json'))).dependencies, { 'tiny-b': '^1.2.0' })
    assert.deepEqual({ ws: await namesIn(root, '/home/ws'), modules: await namesIn(root, '/node_modules') }, before)
  } finally {
    await kernel.terminate()
    await registry.close()
  }
})
