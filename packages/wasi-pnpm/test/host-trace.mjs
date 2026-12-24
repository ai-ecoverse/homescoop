import { realpathSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const PACKAGE = fileURLToPath(new URL('../package/', import.meta.url))
const HOST = 'host/pnpm-host.mjs'
const TRACE = '/tmp/pnpm-host-trace'

function countCalls (host, ctx) {
  const counts = {}
  const readFile = ctx.fs.readFile.bind(ctx.fs)
  ctx.fs.readFile = path => {
    try {
      return readFile(path)
    } catch (error) {
      const key = `ctx.fs.readFile (${error.code})`
      counts[key] = (counts[key] ?? 0) + 1
      throw error
    }
  }
  const imports = host(ctx)
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()
  const operation = (pointer, length) => {
    const bytes = new Uint8Array(ctx.memory().buffer, pointer >>> 0, length >>> 0)
    return JSON.parse(decoder.decode(Uint8Array.from(bytes))).operation
  }
  const outcome = (name, result) => {
    if (name === 'response_len') return result < 0 ? ' (pending)' : ''
    return ['umask', 'uid', 'directory_rename_cheap'].includes(name) || !result ? '' : ` (errno ${result})`
  }
  for (const [module, functions] of Object.entries(imports)) {
    for (const [name, call] of Object.entries(functions)) {
      functions[name] = (...args) => {
        const detail = name === 'operation_start' ? ` ${operation(...args)}` : ''
        const result = call(...args)
        const key = `${module}.${name}${detail}${module === 'pnpm_fs' || name === 'response_len' ? outcome(name, result) : ''}`
        counts[key] = (counts[key] ?? 0) + 1
        ctx.fs.writeFile(`${ctx.env.PNPM_HOST_TRACE}/${ctx.tid}`, encoder.encode(JSON.stringify(counts)))
        return result
      }
    }
  }
  return imports
}

export function tracingModule (source) {
  const original = `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`
  return `import { createImports as host } from '${original}'\n${countCalls}\nexport const createImports = ctx => countCalls(host, ctx)\n`
}

async function readTraces (root) {
  let directory = root
  for (const part of TRACE.split('/').filter(Boolean)) directory = await directory.getDirectoryHandle(part)
  const threads = []
  for await (const [name, handle] of directory.entries()) {
    if (/^\d+$/.test(name)) threads.push(JSON.parse(await (await handle.getFile()).text()))
  }
  return threads
}

export async function traceInstall ({ files, args = [], hostLoopback, base = PACKAGE }) {
  const { createNodeKernel, nodeTransport } = await import('slicc-kernel-trace/node')
  const kernel = await createNodeKernel({ network: { transport: nodeTransport({ hostLoopback }) } })
  try {
    for (const entry of await readdir(base, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue
      const file = join(entry.parentPath, entry.name)
      const path = relative(base, file)
      const bytes = await readFile(file)
      await kernel.writeFile(`/node_modules/@ai-ecoverse/wasi-pnpm/${path}`, path === HOST ? tracingModule(bytes) : bytes)
    }
    for (const [path, content] of Object.entries(files)) await kernel.writeFile(`/home/app/${path}`, content)
    await kernel.writeFile(`${TRACE}/started`, '')
    const start = performance.now()
    const result = await kernel.run(['pnpm', 'install', ...args], { cwd: '/home/app', env: { PNPM_HOST_TRACE: TRACE } })
    const seconds = (performance.now() - start) / 1000
    const threads = await readTraces(kernel.root)
    const calls = {}
    for (const [key, count] of threads.flatMap(Object.entries)) calls[key] = (calls[key] ?? 0) + count
    return { result, calls, threads: threads.length, seconds }
  } finally {
    kernel.terminate()
  }
}

export function report (title, { calls, threads, seconds }) {
  const rows = Object.entries(calls).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  const total = rows.reduce((sum, [, count]) => sum + count, 0)
  return [
    `${title}: ${total} host calls from ${threads} threads in ${seconds.toFixed(1)}s`,
    ...rows.map(([key, count]) => `${String(count).padStart(8)}  ${key}`),
  ].join('\n')
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const [directory, ...args] = process.argv.slice(2)
  if (!directory) {
    console.error('usage: node host-trace.mjs <project directory> [pnpm install arguments]')
    process.exit(2)
  }
  const files = {}
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.isFile()) files[entry.name] = await readFile(join(directory, entry.name))
  }
  const trace = await traceInstall({ files, args })
  console.log(report(`pnpm install in ${directory}`, trace))
  if (trace.result.status !== 0) console.error(`${trace.result.stdout}${trace.result.stderr}`)
  process.exitCode = trace.result.status
}
