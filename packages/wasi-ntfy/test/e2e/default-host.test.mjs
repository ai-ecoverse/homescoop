import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createNodeKernel } from '@ai-ecoverse/slicc-kernel/node'
import { UNAUTHORIZED } from '../../cert/lib/stub.mjs'
import { CASES, check } from '../../cert/lib/hosts.mjs'

const here = path => fileURLToPath(new URL(path, import.meta.url))
const PACKAGES = {
  'wasi-ntfy': here('../../package/'),
  'wasm-bash': here('../node_modules/@ai-ecoverse/wasm-bash/'),
}
const HOME = '/home/app'
const net = { log: [], plan: [] }
const within = (ms, what, promise) => Promise.race([promise, new Promise((resolve, reject) => setTimeout(() => reject(new Error(`${what}: no exit in ${ms} ms, requests so far ${JSON.stringify(net.log)}`)), ms).unref())])
const header = (headers, name) => (headers.find(([key]) => key.toLowerCase() === name) || [])[1] || ''
const transport = {
  traits: { manualRedirects: true, encodedBodies: true, crossOrigin: 'any' },
  async fetch (request) {
    net.log.push({ url: request.url, method: request.method, auth: header(request.headers, 'authorization') })
    const next = net.plan.length > 0 ? net.plan.shift() : UNAUTHORIZED
    const bytes = new TextEncoder().encode(next.body ?? '')
    async function * chunks () { if (bytes.length) yield bytes }
    return { status: next.status ?? 200, statusText: next.statusText ?? '', headers: next.headers ?? [], body: chunks(), cancel: async () => {} }
  },
}

let kernel
before(async () => {
  kernel = await createNodeKernel({ network: { transport } })
  for (const [name, base] of Object.entries(PACKAGES)) {
    for (const entry of await readdir(base, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue
      const file = join(entry.parentPath, entry.name)
      await kernel.writeFile(`/node_modules/@ai-ecoverse/${name}/${relative(base, file)}`, await readFile(file))
    }
  }
})
after(() => kernel?.terminate())

const io = {
  assert,
  config: text => kernel.writeFile(`${HOME}/.config/ntfy/client.yml`, new TextEncoder().encode(text)),
  serve: plan => { net.log = []; net.plan = [...plan] },
  run: (argv, env, streaming) => within(streaming ? 90000 : 60000, argv.join(' '), kernel.run(argv, { cwd: HOME, env: { HOME, ...env } })),
  requests: () => net.log,
}

for (const c of CASES) test(c.name, () => check(io, c))
