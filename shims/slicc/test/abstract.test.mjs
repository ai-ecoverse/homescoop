import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { createNodeKernel } from 'slicc-kernel-abstract/node'
import { createNodeKernel as createOldKernel } from 'slicc-kernel-hosts/node'

const out = new URL('./out/', import.meta.url)
const manifest = {
  name: 'abstract-test',
  version: '0.0.0',
  slicc: { abi: 'emscripten', commands: { 'abstract-test': { glue: 'bin/abstract-test', wasm: 'bin/abstract-test.wasm' } } },
}

async function boot (create, options = {}) {
  const kernel = await create(options)
  await kernel.writeFile('/node_modules/abstract-test/package.json', JSON.stringify(manifest))
  for (const f of ['abstract-test', 'abstract-test.wasm']) {
    await kernel.writeFile(`/node_modules/abstract-test/bin/${f}`, await readFile(new URL(f, out)))
  }
  await kernel.writeFile('/work/keep', '')
  return (...argv) => kernel.run(['abstract-test', ...argv], { cwd: '/work' })
}

const hex = name => Buffer.from(name, 'latin1').toString('hex')
const CLIENT = `8 ${hex('\0client\0')}`
const served = (length, name, files) => [
  `getsockname ${length} ${name}`,
  `short ${length} 1`,
  'again: EADDRINUSE',
  `getpeername ${length} ${name}`,
  `accept ${CLIENT}`,
  'hello',
  `recvfrom ${length} ${name}`,
  'closed: ECONNREFUSED',
  ...files.map(file => `file ${file}`),
  '',
].join('\n')

for (const [runtime, options] of [['its own glue', {}], ["the kernel's runtime", { emscripten: 'kernel', blocking: 'async' }]]) {
  test(`abstract names keep their length and leave no file, with ${runtime}`, async () => {
    const run = await boot(createNodeKernel, options)
    for (const name of ['\0', '\0name', '\0a\0b\0\0', '\0\xff\xfe', '\0\xc3\xa9', `\0${'n'.repeat(107)}`]) {
      const r = await run('serve', hex(name))
      assert.equal(r.stdout, served(name.length, hex(name), ['keep']), r.stderr)
      assert.equal(r.status, 0)
    }
    assert.equal((await run('serve', hex(`\0${'n'.repeat(108)}`))).stdout, 'bind: EINVAL\n')
    assert.equal((await run('connect', hex('\0nobody'))).stdout, 'connect: ECONNREFUSED\n')
  })

  test(`@name is a file, with ${runtime}`, async () => {
    const run = await boot(createNodeKernel, options)
    assert.equal((await run('serve', hex('@name'))).stdout, served(12, hex('/work/@name\0'), ['@name', 'keep']))
  })

  test(`a kernel without abstract sockets refuses them, with ${runtime}`, async () => {
    const run = await boot(createOldKernel, options)
    assert.equal((await run('serve', hex('\0name'))).stdout, 'bind: EINVAL\n')
    assert.equal((await run('connect', hex('\0name'))).stdout, 'connect: ECONNREFUSED\n')
  })
}
