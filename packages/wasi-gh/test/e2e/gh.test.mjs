// End-to-end: gh.wasm and host/gh-host.mjs on slicc-kernel's headless Node
// entry. HTTP stays on a local server. git, when the test installs it, is
// @ai-ecoverse/wasm-git inside the kernel.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readdir, readFile } from 'node:fs/promises'
import { relative, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createNodeKernel, fetchTransport, nodeTransport } from '@ai-ecoverse/slicc-kernel/node'

const here = path => fileURLToPath(new URL(path, import.meta.url))
const PACKAGES = {
  'wasi-gh': here('../../package/'),
  'wasm-git': here('../node_modules/@ai-ecoverse/wasm-git/'),
  'wasm-bash': here('../node_modules/@ai-ecoverse/wasm-bash/'),
  'wasm-coreutils': here('../node_modules/@ai-ecoverse/wasm-coreutils/'),
}

async function install (kernel, name) {
  const base = PACKAGES[name]
  for (const entry of await readdir(base, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const file = join(entry.parentPath, entry.name)
    let data = await readFile(file)
    if (name === 'wasi-gh' && kernel.hostModule === false && relative(base, file) === 'package.json') {
      const manifest = JSON.parse(data)
      delete manifest.slicc.commands.gh.imports
      data = Buffer.from(JSON.stringify(manifest))
    }
    await kernel.writeFile(`/node_modules/@ai-ecoverse/${name}/${relative(base, file)}`, data)
  }
}

async function kernelWith ({ hostModule = true, git = false, coreutils = false, blocking, transport = nodeTransport({ hostLoopback: true }) } = {}) {
  const kernel = await createNodeKernel({
    network: { transport },
    ...(blocking === 'async' ? { blocking: 'async', emscripten: 'kernel' } : {}),
  })
  kernel.hostModule = hostModule
  await install(kernel, 'wasi-gh')
  if (git) {
    await install(kernel, 'wasm-bash')
    await install(kernel, 'wasm-git')
  }
  if (coreutils) await install(kernel, 'wasm-coreutils')
  return kernel
}

const output = result => `${result.stdout}${result.stderr}`

async function serve () {
  const server = createServer((req, res) => {
    const chunks = []
    req.on('data', chunk => chunks.push(chunk))
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8')
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ method: req.method, url: req.url, auth: req.headers.authorization ?? '', body }))
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return { base: `http://host.slicc.internal:${server.address().port}`, close: () => new Promise(resolve => server.close(resolve)) }
}

const env = {
  HOME: '/home/app',
  GH_CONFIG_DIR: '/home/app/.config/gh',
  GH_TOKEN: 'test-token',
  GH_NO_UPDATE_NOTIFIER: '1',
}

test('gh version prints the pinned release', async () => {
  const kernel = await kernelWith()
  try {
    const result = await kernel.run(['gh', 'version'], { cwd: '/home/app', env })
    assert.equal(result.status, 0, output(result))
    assert.match(result.stdout, /^gh version 2\.108\.0 \(2026-12-16\)\nhttps:\/\/github\.com\/cli\/cli\/releases\/tag\/v2\.108\.0\n/)
  } finally {
    kernel.terminate()
  }
})

test('gh api sends an absolute URL through the host module', async () => {
  const kernel = await kernelWith()
  const server = await serve()
  try {
    const result = await kernel.run(['gh', 'api', `${server.base}/user`, '-X', 'POST', '-f', 'title=hi'], { cwd: '/home/app', env })
    assert.equal(result.status, 0, output(result))
    const body = JSON.parse(result.stdout)
    assert.equal(body.method, 'POST')
    assert.equal(body.url, '/user')
    assert.match(body.body, /hi/)
  } finally {
    await server.close()
    kernel.terminate()
  }
})

test('without the host module, gh api says the runtime cannot open a connection', async () => {
  const kernel = await kernelWith({ hostModule: false })
  const server = await serve()
  try {
    const result = await kernel.run(['gh', 'api', `${server.base}/user`], { cwd: '/home/app', env })
    assert.notEqual(result.status, 0)
    assert.match(output(result), /needs slicc-kernel with @ai-ecoverse\/wasi-gh's host module/)
  } finally {
    await server.close()
    kernel.terminate()
  }
})

test('gh runs wasm-git inside a repository', async () => {
  const kernel = await kernelWith({ git: true })
  try {
    const gitEnv = { ...env, GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@example.invalid' }
    let result = await kernel.run(['git', 'init', '-q', '-b', 'main'], { cwd: '/home/app', env: gitEnv })
    assert.equal(result.status, 0, output(result))
    result = await kernel.run(['git', 'remote', 'add', 'origin', 'https://github.com/cli/cli.git'], { cwd: '/home/app', env: gitEnv })
    assert.equal(result.status, 0, output(result))
    result = await kernel.run(['gh', 'repo', 'set-default', '--view'], { cwd: '/home/app', env })
    assert.equal(result.status, 0, output(result))
    assert.match(result.stderr, /No default remote repository has been set/)
  } finally {
    kernel.terminate()
  }
})

// The async process host is how slicc-kernel runs programs in a Cloudflare
// Dynamic Worker. The kernel calls createAsyncImports there.
test('on the async process host, gh api goes through the kernel transport, token placeholder included', async () => {
  const seen = []
  const gateway = async (url, init) => {
    seen.push(`${init.method} ${url} ${new Headers(init.headers).get('authorization')}`)
    return Response.json({ full_name: 'cli/cli' })
  }
  const kernel = await kernelWith({ blocking: 'async', transport: fetchTransport({ fetch: gateway, redirect: 'manual' }) })
  try {
    const result = await kernel.run(['gh', 'api', 'repos/cli/cli', '--jq', '.full_name'], { cwd: '/home/app', env })
    assert.equal(result.status, 0, output(result))
    assert.equal(result.stdout, 'cli/cli\n')
    assert.deepEqual(seen, ['GET https://api.github.com/repos/cli/cli token test-token'])
  } finally {
    kernel.terminate()
  }
})

test('on the async process host, gh runs wasm-git inside a repository', async () => {
  const kernel = await kernelWith({ blocking: 'async', git: true })
  try {
    const gitEnv = { ...env, GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@example.invalid' }
    let result = await kernel.run(['git', 'init', '-q', '-b', 'main'], { cwd: '/home/app', env: gitEnv })
    assert.equal(result.status, 0, output(result))
    result = await kernel.run(['git', 'remote', 'add', 'origin', 'https://github.com/cli/cli.git'], { cwd: '/home/app', env: gitEnv })
    assert.equal(result.status, 0, output(result))
    result = await kernel.run(['gh', 'repo', 'set-default', '--view'], { cwd: '/home/app', env })
    assert.equal(result.status, 0, output(result))
    assert.match(result.stderr, /No default remote repository has been set/)
  } finally {
    kernel.terminate()
  }
})

const loggedIn = { HOME: '/home/app', GH_CONFIG_DIR: '/home/app/.config/gh', GH_NO_UPDATE_NOTIFIER: '1' }

const hosts = ({ access, refresh, expiresAt }) => `github.com:
    users:
        octocat:
            refreshable_oauth_token:
                access_token: ${access}
                refresh_token: ${refresh}
                expires_in: "28800"
                expires_at: "${expiresAt}"
    user: octocat
    git_protocol: https
`

const EXPIRED = hosts({ access: 'gho_expired', refresh: 'ghr_first', expiresAt: '2026-01-01T00:00:00Z' })
const VALID = hosts({ access: 'gho_valid', refresh: 'ghr_first', expiresAt: '2099-01-01T00:00:00Z' })

function github ({ exchangeMs = 1500 } = {}) {
  const seen = { exchanges: [], api: [], revoked: [] }
  let refresh = 'ghr_first'
  const fetch = async (url, init = {}) => {
    const { hostname, pathname } = new URL(url)
    const auth = new Headers(init.headers).get('authorization')
    const body = init.body ? await new Response(init.body).text() : ''
    if (hostname === 'github.com' && pathname === '/login/oauth/access_token') {
      const form = new URLSearchParams(body)
      seen.exchanges.push(form.get('refresh_token'))
      const known = form.get('refresh_token') === refresh
      if (known) refresh = `ghr_after_${seen.exchanges.length}`
      const next = refresh
      await new Promise(resolve => setTimeout(resolve, exchangeMs))
      const answer = known
        ? { access_token: 'gho_renewed', token_type: 'bearer', scope: 'repo', refresh_token: next, expires_in: '28800', refresh_token_expires_in: '15811200' }
        : { error: 'bad_refresh_token', error_description: 'The refresh token passed is incorrect or expired.' }
      return new Response(new URLSearchParams(answer).toString(), { headers: { 'content-type': 'application/x-www-form-urlencoded' } })
    }
    if (init.method === 'DELETE' && /^\/applications\/[^/]+\/token$/.test(pathname)) {
      seen.revoked.push(JSON.parse(body).access_token)
      return new Response(null, { status: 204 })
    }
    seen.api.push(`${init.method} ${pathname} ${auth}`)
    return Response.json({ login: 'octocat' })
  }
  return { seen, transport: fetchTransport({ fetch, redirect: 'manual' }) }
}

for (const blocking of [undefined, 'async']) {
  const where = blocking === 'async' ? 'on the async process host, ' : ''
  test(`${where}two gh processes with an expired token refresh it once`, async () => {
    const { seen, transport } = github()
    const kernel = await kernelWith({ blocking, transport })
    try {
      await kernel.writeFile('/home/app/.config/gh/hosts.yml', EXPIRED)
      const results = await Promise.all([1, 2].map(() => kernel.run(['gh', 'api', 'user', '--jq', '.login'], { cwd: '/home/app', env: loggedIn })))
      for (const result of results) {
        assert.equal(result.status, 0, output(result))
        assert.equal(result.stdout, 'octocat\n')
        assert.equal(result.stderr, '')
      }
      assert.deepEqual(seen.exchanges, ['ghr_first'])
      assert.deepEqual(seen.api, ['GET /user token gho_renewed', 'GET /user token gho_renewed'])
      const stored = new TextDecoder().decode(await kernel.readFile('/home/app/.config/gh/hosts.yml'))
      assert.match(stored, /access_token: gho_renewed/)
      assert.match(stored, /refresh_token: ghr_after_1/)
    } finally {
      kernel.terminate()
    }
  })
}

test('GH_TOKEN is sent as it is and never refreshed, with an expired login stored', async () => {
  const { seen, transport } = github()
  const kernel = await kernelWith({ transport })
  try {
    await kernel.writeFile('/home/app/.config/gh/hosts.yml', EXPIRED)
    const result = await kernel.run(['gh', 'api', 'user', '--jq', '.login'], { cwd: '/home/app', env })
    assert.equal(result.status, 0, output(result))
    assert.deepEqual(seen, { exchanges: [], api: ['GET /user token test-token'], revoked: [] })
  } finally {
    kernel.terminate()
  }
})

test('gh auth logout revokes the stored token, and --no-revoke does not', async () => {
  for (const [args, revoked] of [[[], ['gho_valid']], [['--no-revoke'], []]]) {
    const { seen, transport } = github()
    const kernel = await kernelWith({ git: true, transport })
    try {
      await kernel.writeFile('/home/app/.config/gh/hosts.yml', VALID)
      const result = await kernel.run(['gh', 'auth', 'logout', '-h', 'github.com', '-u', 'octocat', ...args], { cwd: '/home/app', env: loggedIn })
      assert.equal(result.status, 0, output(result))
      assert.match(result.stderr, /Logged out of github\.com account octocat/)
      assert.deepEqual(seen, { exchanges: [], api: [], revoked })
      const stored = new TextDecoder().decode(await kernel.readFile('/home/app/.config/gh/hosts.yml'))
      assert.doesNotMatch(stored, /gho_valid|ghr_first/)
    } finally {
      kernel.terminate()
    }
  }
})

function events (frames, everyMs) {
  const encoder = new TextEncoder()
  let timer
  return new Response(new ReadableStream({
    start (controller) {
      for (const frame of frames) controller.enqueue(encoder.encode(frame))
      timer = setInterval(() => controller.enqueue(encoder.encode(': heartbeat\n\n')), everyMs)
      timer.unref()
    },
    cancel () { clearInterval(timer) },
  }), { headers: { 'content-type': 'text/event-stream' } })
}

const REVIEW = 'com.github.pull_request.review.submitted.v1'

async function listen (frames, everyMs, args) {
  const seen = []
  const fetch = async (url, init = {}) => {
    const { pathname } = new URL(url)
    seen.push(`${init.method} ${pathname} ${new Headers(init.headers).get('authorization')}`)
    if (init.method === 'POST') return Response.json({ id: 'sub1', status: 'active' }, { status: 201 })
    return events(frames, everyMs)
  }
  const kernel = await kernelWith({ transport: fetchTransport({ fetch, redirect: 'manual' }) })
  try {
    const started = Date.now()
    const result = await kernel.run(['gh', 'event', 'listen', '--resource', 'https://github.com/cli/cli/pull/1', '--event', REVIEW, ...args], { cwd: '/home/app', env })
    return { result, seen, ms: Date.now() - started }
  } finally {
    kernel.terminate()
  }
}

test('gh event listen prints an event while the stream stays open, then exits', async () => {
  const { result, seen } = await listen([`event: ${REVIEW}\ndata: {"type":"${REVIEW}","data":{"api_url":"https://api.github.com/x"}}\n\n`], 60000, [])
  assert.equal(result.status, 0, output(result))
  assert.deepEqual(JSON.parse(result.stdout), { type: REVIEW, data: { api_url: 'https://api.github.com/x' } })
  assert.equal(seen.length, 2)
  for (const request of seen) assert.match(request, / token test-token$/)
})

for (const [what, everyMs] of [['only heartbeats arrive', 1000], ['nothing arrives', 60000]]) {
  test(`gh event listen --timeout ends with status 8 when ${what}`, { timeout: 60000 }, async () => {
    const { result, seen, ms } = await listen([': heartbeat\n\n'], everyMs, ['--timeout', '3'])
    assert.equal(result.status, 8, output(result))
    assert.match(result.stderr, /Listening for events[\s\S]*Timed out waiting for events\./)
    assert.equal(seen.length, 2)
    assert.ok(ms >= 3000 && ms < 20000, `${ms} ms`)
  })
}

for (const [what, login, token, status, api] of [
  ['only GH_TOKEN is set', false, 'test-token', 4, []],
  ['gh auth login stored a login', true, undefined, 0, ['GET /user token gho_valid']],
  ['both are there', true, 'test-token', 0, ['GET /user token gho_valid']],
]) {
  test(`gh api inside an extension, when ${what}`, async () => {
    const { seen, transport } = github()
    const kernel = await kernelWith({ git: true, coreutils: true, transport })
    try {
      const file = '/home/app/.local/share/gh/extensions/gh-me/gh-me'
      await kernel.writeFile(file, '#!/usr/bin/env bash\n"$GH_PATH" api user --jq .login\n')
      let result = await kernel.run(['chmod', '755', file], { cwd: '/home/app' })
      assert.equal(result.status, 0, output(result))
      if (login) await kernel.writeFile('/home/app/.config/gh/hosts.yml', VALID)
      result = await kernel.run(['gh', 'me'], { cwd: '/home/app', env: { ...loggedIn, GH_NO_EXTENSION_UPDATE_NOTIFIER: '1', ...(token ? { GH_TOKEN: token } : {}) } })
      assert.equal(result.status, status, output(result))
      if (status === 0) assert.equal(result.stdout, 'octocat\n')
      else assert.match(result.stderr, /gh auth login/)
      assert.deepEqual(seen.api, api)
    } finally {
      kernel.terminate()
    }
  })
}
