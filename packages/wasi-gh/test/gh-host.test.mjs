import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createAsyncHost, createAsyncImports, createHost, createImports, envObject, fromBase64, PROBE, responseHeaders, toBase64 } from '../package/host/gh-host.mjs'

const bytes = text => new TextEncoder().encode(text)
const b64 = text => toBase64(bytes(text))
const text = value => new TextDecoder().decode(fromBase64(value))

function fakeCtx ({ files = [], env = { PATH: '/usr/bin:/bin' }, children = {}, net = {} } = {}) {
  const calls = []
  const ready = []
  const results = new Map()
  let next = 1
  let fd = 100
  const pipes = new Map()
  const ctx = {
    calls,
    pipes,
    env,
    cwd: () => '/home/app',
    memory: () => ctx.mem,
    mem: new WebAssembly.Memory({ initial: 1 }),
    fs: { exists: path => files.includes(path) },
    spawn: options => {
      calls.push(['spawn', options])
      const child = children[options.argv[0]]
      if (!child) throw Object.assign(new Error('not found'), { code: 'ENOENT' })
      const out = { pid: 42, stdin: fd++, stdout: fd++, stderr: fd++ }
      pipes.set(out.stdout, [...(child.stdout ?? [])].map(bytes))
      pipes.set(out.stderr, [...(child.stderr ?? [])].map(bytes))
      pipes.set('child', child)
      pipes.set('received', [])
      return out
    },
    wait: pid => {
      calls.push(['wait', pid])
      return { status: pipes.get('child').status ?? 0 }
    },
    syscall: request => {
      calls.push(['syscall', request])
      if (request.op === 'fd-close') return null
      if (request.op === 'net-request') {
        if (net.fail) throw Object.assign(new Error('down'), { code: net.fail })
        return { handle: 9, status: net.status ?? 200, headers: net.headers ?? [], ...(net.decoded === false ? { decoded: false } : {}) }
      }
      if (request.op === 'net-read') return net.chunks?.length ? bytes(net.chunks.shift()) : new Uint8Array(0)
      if (request.op === 'net-close') return null
      throw new Error(`unexpected syscall ${request.op}`)
    },
    async: {
      submit: request => {
        const id = next++
        calls.push(['submit', request.op, request.fd])
        if (request.op.startsWith('net-')) {
          if (net.silent > 0) return id
          try {
            results.set(id, { value: ctx.syscall(request) })
          } catch (error) {
            results.set(id, { error: error.code })
          }
          ready.push(id)
          return id
        }
        const child = pipes.get('child')
        let value
        if (request.op === 'fd-read') {
          value = { value: pipes.get(request.fd).shift() ?? new Uint8Array(0) }
        } else if (request.op === 'fd-write') {
          const length = request.body.length
          pipes.get('received').push(new TextDecoder().decode(request.body.subarray(0, length)))
          value = { value: length }
        }
        results.set(id, value)
        ready.push(id)
        return id
      },
      wait: ms => {
        calls.push(['async.wait', ms])
        if (ready.length > 0) return ready.shift()
        if (net.silent > 0 && --net.silent === 0) for (let id = 1; id < next; id++) if (!results.has(id)) results.set(id, { value: net.late })
        return 0
      },
      take: id => results.get(id),
      cancel: id => { calls.push(['cancel', id]) },
    },
  }
  return ctx
}

test('probe answers the magic the wasm import checks', () => {
  const { gh_host: host } = createImports(fakeCtx())
  assert.equal(host.probe(), PROBE)
})

test('envObject splits KEY=value and keeps equals in the value', () => {
  assert.deepEqual(envObject(['GH_TOKEN=abc', 'EMPTY=', 'A=b=c', 'nope']), { GH_TOKEN: 'abc', EMPTY: '', A: 'b=c' })
})

test('responseHeaders drops content-encoding after the kernel decoded the body', () => {
  assert.deepEqual(responseHeaders({ headers: [['Content-Encoding', 'gzip'], ['Content-Length', '4'], ['Content-Type', 'application/json']] }), [['Content-Type', 'application/json']])
  assert.deepEqual(responseHeaders({ decoded: false, headers: [['Content-Encoding', 'gzip']] }), [['Content-Encoding', 'gzip']])
})

test('which finds a PATH file and still names a slicc command that is not a file', () => {
  const host = createHost(fakeCtx({ files: ['/usr/bin/git'] }))
  assert.equal(host({ op: 'which', name: 'git' }), '/usr/bin/git')
  assert.equal(host({ op: 'which', name: 'gh' }), 'gh')
  assert.equal(host({ op: 'which', name: '/no/such' }), '')
})

test('run spawns a command, writes stdin and returns status and output', () => {
  const ctx = fakeCtx({ children: { git: { status: 0, stdout: ['rev-parse'], stderr: [''] } } })
  const host = createHost(ctx)
  const value = host({ op: 'run', argv: ['git', 'rev-parse'], env: ['GH_TOKEN=t'], dir: '/home/app', stdin: b64('in') })
  assert.equal(value.status, 0)
  assert.equal(text(value.stdout), 'rev-parse')
  assert.deepEqual(ctx.pipes.get('received'), ['in'])
  assert.equal(ctx.calls.find(([op]) => op === 'spawn')[1].env.GH_TOKEN, 't')
})

test('run inherits process stdin instead of writing the pipe', () => {
  const ctx = fakeCtx({ children: { git: { status: 0, stdout: [''], stderr: [''] } } })
  const host = createHost(ctx)
  const value = host({ op: 'run', argv: ['git', 'status'], inherit: true, stdin: b64('kept') })
  assert.equal(value.status, 0)
  assert.equal(ctx.calls.find(([op]) => op === 'spawn')[1].stdin, 'inherit')
  assert.equal(ctx.calls.some((call) => call[0] === 'submit' && call[1] === 'fd-write'), false)
  assert.deepEqual(ctx.pipes.get('received') ?? [], [])
})

test('lock and unlock use the kernel file locks', async () => {
  const ctx = fakeCtx()
  const held = new Set()
  ctx.fds = {
    tryLock: (fd, exclusive) => {
      ctx.calls.push(['lock', fd, exclusive])
      if (held.has(fd)) return 6
      held.add(fd)
      return 0
    },
    unlock: fd => { held.delete(fd) },
  }
  const host = createHost(ctx)
  assert.equal(host({ op: 'lock', fd: 7 }), true)
  assert.equal(host({ op: 'lock', fd: 7 }), false)
  assert.equal(host({ op: 'unlock', fd: 7 }), null)
  const asyncHost = createAsyncHost(ctx)
  assert.equal(await asyncHost({ op: 'lock', fd: 7 }), true)
  assert.deepEqual(ctx.calls, [['lock', 7, true], ['lock', 7, true], ['lock', 7, true]])
})

test('chmod sets the mode on the kernel file', () => {
  const modes = []
  const ctx = fakeCtx()
  ctx.fs.chmod = (path, mode) => modes.push([path, mode])
  const host = createHost(ctx)
  assert.equal(host({ op: 'chmod', path: '/home/gh/.config/gh/hosts.yml', mode: 0o600 }), null)
  assert.deepEqual(modes, [['/home/gh/.config/gh/hosts.yml', 0o600]])
})

test('run with attach gives the child the streams of gh and waits for it', async () => {
  const ctx = fakeCtx({ children: { '/ext/gh-hello': { status: 3 } } })
  const request = { op: 'run', argv: ['/ext/gh-hello', 'a'], env: ['A=1'], dir: '', attach: true }
  assert.deepEqual(createHost(ctx)(request), { status: 3 })
  assert.deepEqual(ctx.calls, [
    ['spawn', { argv: ['/ext/gh-hello', 'a'], env: { A: '1' }, cwd: '/home/app', stdin: 'inherit', stdout: 'inherit', stderr: 'inherit' }],
    ['wait', 42],
  ])
  assert.deepEqual(await createAsyncHost(asyncCtx(ctx))(request), { status: 3 })
})

test('run reports a missing command', () => {
  const host = createHost(fakeCtx())
  assert.throws(() => host({ op: 'run', argv: ['git'] }), /executable file not found/)
})

test('http reads a body and closes the handle', () => {
  const ctx = fakeCtx({ net: { status: 200, headers: [['Content-Type', 'application/json']], chunks: ['{"login":"octocat"}'] } })
  const host = createHost(ctx)
  const { value: head } = host({ op: 'http', method: 'GET', url: 'http://127.0.0.1:9/user', headers: [], body: '', wait: 250 })
  assert.equal(head.status, 200)
  assert.equal(text(host({ op: 'http.read', handle: head.handle, wait: 250 }).value), '{"login":"octocat"}')
  assert.equal(text(host({ op: 'http.read', handle: head.handle }).value), '')
  assert.equal(host({ op: 'http.close', handle: head.handle }), null)
})

test('http and http.read answer pending while the network is silent, and go on from there', () => {
  for (const [request, late, want] of [
    [{ op: 'http', url: 'https://api.github.com/user' }, { handle: 9, status: 200, headers: [] }, { handle: 9, status: 200, headers: [] }],
    [{ op: 'http.read', handle: 9 }, bytes('data'), b64('data')],
  ]) {
    const ctx = fakeCtx({ net: { silent: 2, late } })
    const host = createHost(ctx)
    const first = host({ ...request, wait: 0 })
    assert.deepEqual(first, { pending: 1 })
    assert.deepEqual(host({ ...request, ...first, wait: 1000 }), { value: want })
    assert.equal(ctx.calls.filter(([name]) => name === 'submit').length, 1)
    assert.ok(ctx.calls.filter(([name]) => name === 'async.wait').every(([, ms]) => ms > 0 && ms <= 1000))
    assert.equal(host({ op: 'http.cancel', pending: 1 }), null)
    assert.deepEqual(ctx.calls.at(-1), ['cancel', 1])
    assert.equal(host({ op: 'http.close', handle: 9, reading: true }), null)
    assert.deepEqual(ctx.calls.findLast(([name]) => name === 'submit').slice(0, 2), ['submit', 'net-close'])
  }
})

test('createImports exchanges JSON through call and take', () => {
  const ctx = fakeCtx()
  const { gh_host: host } = createImports(ctx)
  const request = new TextEncoder().encode(JSON.stringify({ op: 'which', name: '' }))
  const memory = new Uint8Array(ctx.memory().buffer)
  memory.set(request, 64)
  const size = host.call(64, request.length)
  const taken = memory.slice(0, size)
  host.take(0)
  assert.deepEqual(JSON.parse(new TextDecoder().decode(memory.slice(0, size))), { ok: true, value: '' })
  assert.equal(taken.length, size)
})

test('base64 round trip', () => {
  assert.equal(text(b64('gh')), 'gh')
  assert.equal(fromBase64('').length, 0)
})

// The async process host's ctx: every call that reaches the kernel answers a
// promise, and a failure is a rejection.
function asyncCtx (ctx) {
  const later = fn => (...args) => {
    try {
      return Promise.resolve(fn(...args))
    } catch (error) {
      return Promise.reject(error)
    }
  }
  const wrap = table => Object.fromEntries(Object.entries(table).map(([name, fn]) => [name, typeof fn === 'function' ? later(fn) : fn]))
  return {
    ...ctx,
    cwd: later(ctx.cwd),
    fs: wrap(ctx.fs),
    spawn: later(ctx.spawn),
    wait: later(ctx.wait),
    syscall: later(ctx.syscall),
    async: wrap(ctx.async),
  }
}

test('createAsyncHost answers the same operations over a ctx of promises', async () => {
  const host = createAsyncHost(asyncCtx(fakeCtx({ files: ['/usr/bin/git'], children: { git: { status: 3, stdout: ['out'], stderr: ['err'] } } })))
  assert.equal(await host({ op: 'which', name: 'git' }), '/usr/bin/git')
  assert.equal(await host({ op: 'which', name: '/usr/bin/git' }), '/usr/bin/git')
  const ran = await host({ op: 'run', argv: ['git', 'status'], stdin: b64('in') })
  assert.equal(ran.status, 3)
  assert.equal(text(ran.stdout), 'out')
  assert.equal(text(ran.stderr), 'err')
  await assert.rejects(host({ op: 'run', argv: ['nope'] }), /executable file not found/)
  await assert.rejects(host({ op: 'nope' }), /unknown gh_host operation nope/)
})

test('createAsyncHost reads an HTTP body and reports an unreachable host', async () => {
  const host = createAsyncHost(asyncCtx(fakeCtx({ net: { chunks: ['{"full_name":"cli/cli"}'] } })))
  const { value: head } = await host({ op: 'http', method: 'GET', url: 'https://api.github.com/repos/cli/cli', headers: [['Authorization', 'token placeholder']] })
  assert.equal(head.status, 200)
  assert.equal(text((await host({ op: 'http.read', handle: head.handle })).value), '{"full_name":"cli/cli"}')
  assert.equal(await host({ op: 'http.close', handle: head.handle }), null)
  const down = createAsyncHost(asyncCtx(fakeCtx({ net: { fail: 'ENETUNREACH' } })))
  await assert.rejects(down({ op: 'http', url: 'https://api.github.com/' }), /could not reach api\.github\.com \(ENETUNREACH\)/)
})

test('createAsyncImports gives gh_host.call as an async function, so the kernel suspends gh.wasm', async () => {
  const ctx = asyncCtx(fakeCtx())
  const { gh_host: host } = createAsyncImports(ctx)
  assert.equal(host.call.constructor.name, 'AsyncFunction')
  assert.equal(host.probe(), PROBE)
  const request = new TextEncoder().encode(JSON.stringify({ op: 'which', name: '' }))
  const memory = new Uint8Array(ctx.memory().buffer)
  memory.set(request, 64)
  const size = await host.call(64, request.length)
  host.take(0)
  assert.deepEqual(JSON.parse(new TextDecoder().decode(memory.slice(0, size))), { ok: true, value: '' })
  const bad = new TextEncoder().encode('{"op":"nope"}')
  memory.set(bad, 64)
  const failed = await host.call(64, bad.length)
  host.take(0)
  assert.deepEqual(JSON.parse(new TextDecoder().decode(memory.slice(0, failed))), { ok: false, error: 'unknown gh_host operation nope' })
})
