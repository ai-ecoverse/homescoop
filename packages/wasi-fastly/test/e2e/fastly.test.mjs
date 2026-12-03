// End-to-end: fastly.wasm and host/fastly-host.mjs on slicc-kernel's
// headless Node entry, with a network transport that records every request
// and answers for api.fastly.com itself. Nothing leaves the machine.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { attachKernel, createNodeKernel } from '@ai-ecoverse/slicc-kernel/node'
import { identityProvider } from '../../cert/lib/idp.mjs'
import { agentPattern, versionPattern } from '../../cert/lib/version.mjs'

const PACKAGE = fileURLToPath(new URL('../../package/', import.meta.url))
const HOME = '/home/app'
const TOKEN = 'sealed-placeholder'
const SERVICE = { id: 'SU1Z0isxPaozGVKXdv0eY', name: 'cert-service', type: 'vcl', version: 3, created_at: '2026-11-01T10:00:00Z', updated_at: '2026-11-02T10:00:00Z', versions: [{ number: 3, active: true }] }

function recorder () {
  const seen = []
  const idp = identityProvider()
  let refreshes = 0
  const json = (status, value) => ({ status, statusText: status === 200 ? 'OK' : 'Error', headers: [['content-type', 'application/json']], body: JSON.stringify(value) })
  const answer = request => {
    const url = new URL(request.url)
    const header = name => Object.entries(request.headers ?? {}).concat(Array.isArray(request.headers) ? request.headers : [])
      .find(([key]) => key.toLowerCase() === name)?.[1] ?? ''
    const body = request.body instanceof Uint8Array ? new TextDecoder().decode(request.body) : String(request.body ?? '')
    seen.push({ method: request.method, url: request.url, key: header('fastly-key'), agent: header('user-agent'), auth: header('authorization'), body })
    if (url.hostname === 'accounts.fastly.com') {
      if (url.pathname.endsWith('/.well-known/openid-configuration')) return json(200, idp.metadata)
      if (url.pathname.endsWith('/certs')) return json(200, { keys: [idp.jwk] })
      if (url.pathname.endsWith('/token')) {
        const form = new URLSearchParams(body)
        if (form.get('grant_type') === 'refresh_token') {
          if (form.get('refresh_token') !== 'refresh-1') return json(400, { error: 'invalid_grant' })
          refreshes += 1
          return json(200, { access_token: idp.accessToken({ jti: `refreshed-${refreshes}` }), id_token: 'id-token', refresh_token: 'refresh-2', expires_in: 300, refresh_expires_in: 1800, token_type: 'Bearer' })
        }
        if (form.get('grant_type') !== 'authorization_code' || form.get('code') !== 'the-code') return json(400, { error: 'invalid_grant' })
        return json(200, { access_token: idp.accessToken(), id_token: 'id-token', refresh_token: 'refresh-1', expires_in: 300, refresh_expires_in: 1800, token_type: 'Bearer' })
      }
    }
    if (url.hostname === 'api.fastly.com' && url.pathname === '/login-enhanced' && request.method === 'POST') {
      const token = header('authorization').startsWith('Bearer ') ? `sso-api-token-${refreshes}` : ''
      return token ? json(200, { access_token: token, customer_id: 'c1', expires_at: '2099-01-01T00:00:00Z', id: 'tok1', name: 'sso', user_id: 'u1' }) : json(401, { msg: 'no bearer' })
    }
    if (url.hostname === 'api.fastly.com' && url.pathname === '/current_customer' && header('fastly-key').startsWith('sso-api-token')) return json(200, { id: 'c1', name: 'Cert Customer' })
    if (url.hostname !== 'api.fastly.com') return json(503, { msg: `not reachable in this test: ${url.hostname}` })
    if (header('fastly-key') === '') return json(401, { msg: 'Provided credentials are missing or invalid' })
    if (header('fastly-key').startsWith('sso-api-token') && url.pathname !== '/service' && url.pathname !== '/tokens/self') return json(404, { msg: `no ${url.pathname}` })
    if (url.pathname === '/service') return json(200, [{ ...SERVICE, name: `cert-service for ${header('fastly-key')}` }])
    if (url.pathname === '/tokens/self') return json(200, { id: 'tok1', name: 'cert-token', user_id: 'u1', customer_id: 'c1', scope: 'global', created_at: '2026-11-01T10:00:00Z' })
    if (url.pathname === '/current_user') return json(200, { id: 'u1', login: 'cert@example.invalid', name: 'Cert', customer_id: 'c1' })
    return json(404, { msg: `no ${url.pathname}` })
  }
  const transport = {
    traits: { manualRedirects: true, encodedBodies: false, crossOrigin: 'any' },
    async fetch (request) {
      const response = answer(request)
      const body = new TextEncoder().encode(response.body)
      return {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
        body: (async function * () { yield body })(),
        cancel () {},
      }
    },
  }
  return { transport, seen, idp }
}

async function install (kernel, { hostModule = true } = {}) {
  for (const entry of await readdir(PACKAGE, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const file = join(entry.parentPath, entry.name)
    const name = relative(PACKAGE, file)
    let data = await readFile(file)
    if (!hostModule && name === 'package.json') {
      const manifest = JSON.parse(data)
      delete manifest.slicc.commands.fastly.imports
      data = Buffer.from(JSON.stringify(manifest))
    }
    await kernel.writeFile(`/node_modules/@ai-ecoverse/wasi-fastly/${name}`, data)
  }
}

async function kernelWith ({ hostModule = true, blocking } = {}) {
  const { transport, seen, idp } = recorder()
  const kernel = await createNodeKernel({
    network: { transport },
    ...(blocking === 'async' ? { blocking: 'async', emscripten: 'kernel' } : {}),
  })
  await install(kernel, { hostModule })
  await kernel.writeFile(`${HOME}/.keep`, '')
  return { kernel, seen, idp }
}

const output = result => `${result.stdout}${result.stderr}`
const run = (kernel, argv, { env = {}, stdin } = {}) =>
  kernel.run(['fastly', ...argv], { cwd: HOME, env: { HOME, ...env }, ...(stdin === undefined ? {} : { stdin }) })

test('fastly version and --help run without the network', async () => {
  const { kernel, seen } = await kernelWith()
  try {
    const version = await run(kernel, ['version'])
    assert.equal(version.status, 0, output(version))
    assert.match(version.stdout, versionPattern())
    const help = await run(kernel, ['--help'])
    assert.equal(help.status, 0, output(help))
    assert.match(output(help), /A tool to interact with the Fastly API/)
    assert.deepEqual(seen, [])
  } finally {
    kernel.terminate()
  }
})

for (const blocking of ['sync', 'async']) {
  test(`FASTLY_API_TOKEN reaches api.fastly.com as Fastly-Key, and nothing else is asked (${blocking} host)`, async () => {
    const { kernel, seen } = await kernelWith({ blocking })
    try {
      const list = await run(kernel, ['service', 'list', '--json'], { env: { FASTLY_API_TOKEN: TOKEN } })
      assert.equal(list.status, 0, output(list))
      const services = JSON.parse(list.stdout)
      assert.equal(services[0].ServiceName ?? services[0].Name ?? services[0].name, `cert-service for ${TOKEN}`)
      // No OpenID Connect metadata (0004), no update check (0003): one
      // request, the command's own.
      assert.equal(seen.length, 1, JSON.stringify(seen))
      assert.equal(new URL(seen[0].url).origin, 'https://api.fastly.com')
      assert.equal(seen[0].key, TOKEN)
      assert.match(seen[0].agent, agentPattern())
    } finally {
      kernel.terminate()
    }
  })
}

test('auth add stores the token in ~/.config/fastly/config.toml, 0600 in a 0700 directory', async () => {
  const { kernel, seen } = await kernelWith()
  try {
    const add = await run(kernel, ['auth', 'add', 'work', '--api-token', 'stored-token'])
    assert.equal(add.status, 0, output(add))
    const config = new TextDecoder().decode(await kernel.readFile(`${HOME}/.config/fastly/config.toml`))
    assert.match(config, /token = "stored-token"/)
    const client = await attachKernel(await kernel.connect())
    try {
      assert.equal((await client.fs.stat(`${HOME}/.config/fastly`)).mode & 0o777, 0o700)
      assert.equal((await client.fs.stat(`${HOME}/.config/fastly/config.toml`)).mode & 0o777, 0o600)
    } finally {
      client.detach?.()
    }
    seen.length = 0
    const list = await run(kernel, ['service', 'list', '--json'])
    assert.equal(list.status, 0, output(list))
    assert.doesNotMatch(list.stderr, /Unprotected configuration file/)
    assert.equal(seen.length, 1, JSON.stringify(seen))
    assert.equal(seen[0].key, 'stored-token')
  } finally {
    kernel.terminate()
  }
})

test('XDG_CONFIG_HOME moves the config file', async () => {
  const { kernel } = await kernelWith()
  try {
    const add = await run(kernel, ['auth', 'add', 'xdg', '--api-token', 'xdg-token'], { env: { XDG_CONFIG_HOME: `${HOME}/xdg` } })
    assert.equal(add.status, 0, output(add))
    const config = new TextDecoder().decode(await kernel.readFile(`${HOME}/xdg/fastly/config.toml`))
    assert.match(config, /token = "xdg-token"/)
  } finally {
    kernel.terminate()
  }
})

test('auth login takes a piped token', async () => {
  const { kernel } = await kernelWith()
  try {
    const login = await run(kernel, ['auth', 'login'], { stdin: 'piped-token\n' })
    assert.equal(login.status, 0, output(login))
    assert.match(output(login), /token stored as "cert-token"/)
    const config = new TextDecoder().decode(await kernel.readFile(`${HOME}/.config/fastly/config.toml`))
    assert.match(config, /token = "piped-token"/)
  } finally {
    kernel.terminate()
  }
})

test('commands that need a native toolchain, a local port or a new binary refuse with a reason', async () => {
  const { kernel, seen } = await kernelWith()
  try {
    await kernel.writeFile(`${HOME}/recv.vcl`, 'set req.http.X-Cert = "1";\n')
    for (const [argv, message] of [
      [['compute', 'build'], /building a Compute package is not available in the Fastly CLI for slicc/],
      [['compute', 'publish'], /building a Compute package is not available in the Fastly CLI for slicc/],
      [['compute', 'serve'], /'fastly compute serve' is not available in the Fastly CLI for slicc: it builds the package and runs it under Viceroy/],
      [['compute', 'init'], /'fastly compute init' is not available/],
      [['compute', 'install-tools'], /'fastly compute install-tools' is not available/],
      [['vcl', 'serve', 'recv.vcl'], /'fastly vcl serve' is not available in the Fastly CLI for slicc: it publishes the VCL to a Fiddle sandbox/],
      [['update'], /'fastly update' is not available/],
    ]) {
      const result = await run(kernel, argv, { env: { FASTLY_API_TOKEN: TOKEN } })
      assert.equal(result.status, 1, `fastly ${argv.join(' ')}: ${output(result)}`)
      assert.match(output(result), message, `fastly ${argv.join(' ')}`)
    }
    // A refused command makes no request.
    assert.deepEqual(seen, [])
  } finally {
    kernel.terminate()
  }
})

const configText = async kernel => new TextDecoder().decode(await kernel.readFile(`${HOME}/.config/fastly/config.toml`))
const SENTINEL = 'piped-line-for-the-command'
const REDIRECT = 'http://localhost:8080/callback?code=the-code&session_state=s1'
const expireAccess = config => config
  .replace(/access_expires_at = "[^"]*"/, 'access_expires_at = "2000-01-01T00:00:00Z"')
  .replace(/api_token_expires_at = "[^"]*"/, 'api_token_expires_at = "2000-01-01T00:00:00Z"')
const needsLogin = {
  'an expired refresh token': { edit: config => expireAccess(config).replace(/refresh_expires_at = "[^"]*"/, 'refresh_expires_at = "2000-01-01T00:00:00Z"'), grants: [] },
  'a rejected refresh token': { edit: config => expireAccess(config).replace(/refresh_token = "refresh-1"/, 'refresh_token = "refresh-revoked"'), grants: ['refresh_token'] },
}

for (const [name, pasted] of [
  ['the redirect URL', 'http://localhost:8080/callback?code=the-code&session_state=s1&iss=https%3A%2F%2Faccounts.fastly.com\n'],
  ['the code alone', 'the-code\n'],
]) {
  test(`auth login --sso takes ${name} on stdin, stores the refresh token, and the CLI renews the token with it`, async () => {
    const { kernel, seen } = await kernelWith()
    try {
      const login = await run(kernel, ['auth', 'login', '--sso', '--token', 'work'], { stdin: pasted })
      assert.equal(login.status, 0, output(login))
      assert.match(output(login), /Authenticated via SSO/)
      assert.doesNotMatch(output(login), /opening the following URL|Starting a local server|Do you want to continue/)

      // The CLI printed the authorization URL; its PKCE challenge is the
      // S256 hash of the verifier it sent to the token endpoint.
      const printed = output(login).match(/https:\/\/accounts\.fastly\.com\/realms\/fastly\/protocol\/openid-connect\/auth\?\S+/)
      assert.ok(printed, output(login))
      const authorize = new URL(printed[0].replace(/\u001b\[[0-9;]*m/g, ''))
      assert.equal(authorize.searchParams.get('client_id'), 'fastly-cli')
      assert.equal(authorize.searchParams.get('redirect_uri'), 'http://localhost:8080/callback')
      assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256')
      const exchange = seen.find(request => request.url.endsWith('/token'))
      const form = new URLSearchParams(exchange.body)
      assert.equal(form.get('code'), 'the-code')
      assert.equal(form.get('redirect_uri'), 'http://localhost:8080/callback')
      assert.equal(createHash('sha256').update(form.get('code_verifier')).digest('base64url'), authorize.searchParams.get('code_challenge'))
      assert.doesNotMatch(output(login), new RegExp(form.get('code_verifier')), 'the verifier is never printed')

      // JWT validated, /login-enhanced called with the bearer access token.
      const enhanced = seen.find(request => request.url.endsWith('/login-enhanced'))
      assert.match(enhanced.auth, /^Bearer ey/)

      const config = await configText(kernel)
      assert.match(config, /\[auth\.tokens\.work\]/)
      assert.match(config, /type = "sso"/)
      assert.match(config, /token = "sso-api-token-0"/)
      assert.match(config, /refresh_token = "refresh-1"/)

      // The access token has expired by the clock below; the next command
      // refreshes it with the stored refresh token, with no login.
      await kernel.writeFile(`${HOME}/.config/fastly/config.toml`, config.replace(/access_expires_at = "[^"]*"/, 'access_expires_at = "2000-01-01T00:00:00Z"'))
      seen.length = 0
      const list = await run(kernel, ['service', 'list', '--json'], { stdin: `${SENTINEL}\n` })
      assert.equal(list.status, 0, output(list))
      assert.doesNotMatch(output(list), /Do you want to continue|Redirect URL or code|following URL/)
      assert.ok(seen.every(request => !request.body.includes(SENTINEL) && !request.url.includes(SENTINEL)), JSON.stringify(seen))
      assert.ok(seen.some(request => request.url.endsWith('/token') && new URLSearchParams(request.body).get('refresh_token') === 'refresh-1'), JSON.stringify(seen.map(request => request.url)))
      assert.equal(seen.at(-1).key, 'sso-api-token-1')
      assert.match(await configText(kernel), /refresh_token = "refresh-2"/)
    } finally {
      kernel.terminate()
    }
  })
}

test('auth login --sso refuses what is not a code or the callback URL, without repeating it', async () => {
  const { kernel, seen } = await kernelWith()
  try {
    for (const [pasted, message] of [
      ['https://example.invalid/other?code=secret-code\n', /expected the address the browser was sent back to/],
      ['http://localhost:8080/callback?error=access_denied&error_description=nope\n', /the sign-in was refused: access_denied nope/],
      ['http://localhost:8080/callback?code=\u2026\n', /the code is redacted/],
      ['\n', /nothing was entered/],
    ]) {
      const login = await run(kernel, ['auth', 'login', '--sso', '--token', 'work'], { stdin: pasted })
      assert.equal(login.status, 1, output(login))
      assert.match(output(login), message)
      assert.doesNotMatch(output(login), /secret-code/)
    }
    assert.equal(seen.some(request => request.url.endsWith('/token') || request.url.endsWith('/login-enhanced')), false, 'a refused paste exchanges nothing')
    assert.doesNotMatch(await kernel.readFile(`${HOME}/.config/fastly/config.toml`).then(data => new TextDecoder().decode(data), () => ''), /sso/)
  } finally {
    kernel.terminate()
  }
})

for (const [name, { edit, grants }] of Object.entries(needsLogin)) {
  test(`service list with ${name} refuses with the login to run, and reads nothing from its stdin`, async () => {
    const { kernel, seen } = await kernelWith()
    try {
      const login = await run(kernel, ['auth', 'login', '--sso', '--token', 'work'], { stdin: `${REDIRECT}\n` })
      assert.equal(login.status, 0, output(login))
      const stale = edit(await configText(kernel))
      await kernel.writeFile(`${HOME}/.config/fastly/config.toml`, stale)
      for (const [flags, stdin] of [
        [[], SENTINEL],
        [['--auto-yes'], SENTINEL],
        [['--non-interactive'], SENTINEL],
        [['--auto-yes'], REDIRECT],
      ]) {
        const what = `service list ${flags.join(' ')} < ${stdin}`
        seen.length = 0
        const list = await run(kernel, ['service', 'list', '--json', ...flags], { stdin: `${stdin}\n` })
        assert.equal(list.status, 1, `${what}: ${output(list)}`)
        assert.match(list.stderr, /Your auth token has expired and needs re-authentication\. The Fastly CLI for slicc does not sign in with SSO inside another command, because it would read the browser's redirect from that command's input\.\n/, what)
        assert.match(list.stderr, /^Log in again with 'fastly auth login --sso --token work', then run the command again\.$/m, what)
        assert.doesNotMatch(output(list), /Do you want to continue|Redirect URL or code|following URL|failed to authenticate|failed to exchange/, what)
        assert.ok(!output(list).includes(stdin), `${what}: stdin is not echoed`)
        assert.ok(seen.every(request => !request.body.includes(stdin) && !request.url.includes(stdin) && !request.body.includes('the-code')), `${what}: ${JSON.stringify(seen)}`)
        assert.deepEqual(seen.filter(request => request.url.endsWith('/token')).map(request => new URLSearchParams(request.body).get('grant_type')), grants, what)
        assert.ok(!seen.some(request => request.url.endsWith('/login-enhanced') || new URL(request.url).pathname === '/service'), `${what}: ${JSON.stringify(seen.map(request => request.url))}`)
        assert.equal(await configText(kernel), stale, `${what}: config.toml is unchanged`)
      }
    } finally {
      kernel.terminate()
    }
  })
}

test('auth login --sso still takes the redirect on stdin when the stored SSO token needs a new login', async () => {
  const { kernel, seen } = await kernelWith()
  try {
    const first = await run(kernel, ['auth', 'login', '--sso', '--token', 'work'], { stdin: `${REDIRECT}\n` })
    assert.equal(first.status, 0, output(first))
    await kernel.writeFile(`${HOME}/.config/fastly/config.toml`, needsLogin['an expired refresh token'].edit(await configText(kernel)))
    seen.length = 0
    const again = await run(kernel, ['auth', 'login', '--sso', '--token', 'work'], { stdin: `${REDIRECT}\n` })
    assert.equal(again.status, 0, output(again))
    assert.match(output(again), /Authenticated via SSO/)
    assert.ok(seen.some(request => request.url.endsWith('/token') && new URLSearchParams(request.body).get('code') === 'the-code'), JSON.stringify(seen.map(request => request.url)))
    assert.doesNotMatch(await configText(kernel), /2000-01-01T00:00:00Z/)
    seen.length = 0
    const list = await run(kernel, ['service', 'list', '--json'])
    assert.equal(list.status, 0, output(list))
    assert.equal(seen.at(-1).key, 'sso-api-token-0')
  } finally {
    kernel.terminate()
  }
})

test('without the host module, API calls report that the runtime cannot open a connection', async () => {
  const { kernel, seen } = await kernelWith({ hostModule: false })
  try {
    const version = await run(kernel, ['version'])
    assert.equal(version.status, 0, output(version))
    const list = await run(kernel, ['service', 'list'], { env: { FASTLY_API_TOKEN: TOKEN } })
    assert.equal(list.status, 1, output(list))
    assert.match(output(list), /needs slicc-kernel with @ai-ecoverse\/wasi-fastly's host module/)
    assert.deepEqual(seen, [])
  } finally {
    kernel.terminate()
  }
})
