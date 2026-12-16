// The far end for wasi-fastly's cert specs (ctx.serve): api.fastly.com as
// the specs need it, and every request logged in the page. accounts.fastly.com
// answers 500 and api.github.com / developer.fastly.com offer a newer CLI,
// so a build that asked them (upstream's OpenID Connect fetch before every
// API call, its update check) shows it in the output or the log.

export const USER = 'cone'
export const HOME = `/home/${USER}`
export const TOKEN = 'sealed-placeholder'
export const SERVICE_ID = 'SU1Z0isxPaozGVKXdv0eY'

// Runs in the page. Self-contained: no closures over this module.
function responder (req) {
  const header = name => (req.headers.find(([key]) => key.toLowerCase() === name) || [])[1] || ''
  const body = req.body instanceof Uint8Array ? new TextDecoder().decode(req.body) : String(req.body || '')
  const url = new URL(req.url)
  window.fastlyLog.push({ method: req.method, url: req.url, key: header('fastly-key'), auth: header('authorization'), agent: header('user-agent'), type: header('content-type'), body })
  const json = (status, value) => ({ status, statusText: status === 200 ? 'OK' : 'Error', headers: [['content-type', 'application/json']], body: JSON.stringify(value) })
  const idp = window.fastlyIdp
  if (url.hostname === 'accounts.fastly.com' && !idp) return json(500, { error: 'accounts.fastly.com is down in this cert' })
  if (url.hostname === 'accounts.fastly.com') {
    if (url.pathname.endsWith('/.well-known/openid-configuration')) return json(200, idp.metadata)
    if (url.pathname.endsWith('/certs')) return json(200, { keys: [idp.jwk] })
    if (req.method === 'POST' && url.pathname.endsWith('/token')) {
      const form = new URLSearchParams(body)
      const grant = { id_token: 'id-token', expires_in: 300, refresh_expires_in: 1800, token_type: 'Bearer' }
      if (form.get('grant_type') === 'refresh_token' && form.get('refresh_token') === 'refresh-1') return json(200, { ...grant, access_token: idp.refreshed, refresh_token: 'refresh-2' })
      if (form.get('grant_type') === 'authorization_code' && form.get('code') === 'the-code') return json(200, { ...grant, access_token: idp.login, refresh_token: 'refresh-1' })
      return json(400, { error: 'invalid_grant' })
    }
    return json(404, { error: `no ${req.method} ${url.pathname} on the identity provider in this cert` })
  }
  if (idp && url.hostname === 'api.fastly.com' && req.method === 'POST' && url.pathname === '/login-enhanced') {
    const bearer = header('authorization')
    const token = bearer === `Bearer ${idp.login}` ? 'sso-api-token-0' : bearer === `Bearer ${idp.refreshed}` ? 'sso-api-token-1' : ''
    return token ? json(200, { access_token: token, customer_id: 'c1', expires_at: '2099-01-01T00:00:00Z', id: 'tok1', name: 'sso', user_id: 'u1' }) : json(401, { msg: 'no bearer access token from the identity provider' })
  }
  if (url.hostname === 'api.github.com' || url.hostname === 'developer.fastly.com') {
    return json(200, { tag_name: 'v99.0.0', name: 'v99.0.0', version: '99.0.0', url: 'https://example.invalid/fastly.tar.gz' })
  }
  if (url.hostname === 'fiddle.fastly.dev') {
    if ((req.method === 'POST' && url.pathname === '/fiddle') || (req.method === 'PUT' && url.pathname === '/fiddle/cert-fiddle')) {
      const vcl = JSON.parse(body).vcl || {}
      const broken = Object.values(vcl).some(source => source.includes('req.http.nope'))
      const lintStatus = broken ? { recv: [{ level: 'error', str: 'req.http.nope', line: 2, message: 'Unknown variable' }], deliver: true, fetch: true } : {}
      return json(200, { fiddle: { id: 'cert-fiddle', srcVersion: 1 }, valid: !broken, lintStatus })
    }
    if (req.method === 'POST' && url.pathname === '/fiddle/cert-fiddle/execute') return json(200, { sessionID: 'cert-session' })
    if (req.method === 'GET' && url.pathname === '/results/cert-session/stream') {
      const clientFetch = { req: 'GET / HTTP/2', resp: 'HTTP/2 200 OK\ncontent-type: text/plain; charset=utf-8\nx-cache: MISS', status: 200, bodyPreview: 'hello from the cert edge', bodyBytesReceived: 24, isText: true, complete: true }
      const result = { id: 'cert-session', requestCount: 1, execHost: '00fa571c00-00000000-cert-fiddlev1-1-100.exec64.fiddle.fastly.dev', clientFetches: { 0: clientFetch }, originFetches: {}, events: [] }
      return { status: 200, statusText: 'OK', headers: [['content-type', 'text/event-stream']], body: `event: updateResult\ndata: ${JSON.stringify(result)}\n\n` }
    }
    return json(404, { msg: `no ${req.method} ${url.pathname} on the sandbox in this cert` })
  }
  if (url.hostname !== 'api.fastly.com') return json(502, { msg: `no such host in this cert: ${url.hostname}` })
  const key = header('fastly-key')
  if (!window.fastlyTokens.includes(key)) return json(401, { msg: 'Provided credentials are missing or invalid' })
  const service = { id: 'SU1Z0isxPaozGVKXdv0eY', name: `cert-service for ${key}`, type: 'vcl', version: 3, customer_id: 'c1', created_at: '2026-11-01T10:00:00Z', updated_at: '2026-11-02T10:00:00Z', versions: [{ number: 3, active: true, service_id: 'SU1Z0isxPaozGVKXdv0eY' }] }
  if (req.method === 'GET' && url.pathname === '/service') return json(200, [service])
  if (req.method === 'POST' && url.pathname === '/service') {
    const form = new URLSearchParams(body)
    return json(200, { ...service, id: 'NEWSERVICE0000000000a', name: form.get('name'), type: form.get('type'), version: 1 })
  }
  if (url.pathname === '/tokens/self') return json(200, { id: 'tok1', name: 'cert-token', user_id: 'u1', customer_id: 'c1', scope: 'global', created_at: '2026-11-01T10:00:00Z' })
  if (url.pathname === '/current_user') return json(200, { id: 'u1', login: 'cert@example.invalid', name: 'Cert', customer_id: 'c1' })
  if (url.pathname === '/current_customer') return json(200, { id: 'c1', name: 'Cert Customer' })
  if (req.method === 'GET' && url.pathname === '/service/SU1Z0isxPaozGVKXdv0eY/version/4') return json(200, { number: 4, service_id: 'SU1Z0isxPaozGVKXdv0eY', active: false, locked: false })
  if (req.method === 'POST' && url.pathname === '/service/SU1Z0isxPaozGVKXdv0eY/version/4/backend') {
    if (!header('content-type').startsWith('application/json')) return json(415, { msg: 'backend create takes a JSON body in this cert' })
    return json(200, { ...JSON.parse(body), service_id: 'SU1Z0isxPaozGVKXdv0eY', version: 4 })
  }
  return json(404, { msg: `no ${req.method} ${url.pathname} in this cert` })
}

// tokens: the Fastly-Key values api.fastly.com accepts.
export async function stub (ctx, tokens = [TOKEN], identityProvider) {
  const exp = Math.floor(Date.now() / 1000) + 3600
  const idp = identityProvider && { metadata: identityProvider.metadata, jwk: identityProvider.jwk, login: identityProvider.accessToken({ exp, jti: 'login' }), refreshed: identityProvider.accessToken({ exp, jti: 'refreshed' }) }
  await ctx.page.evaluate(([list, provider]) => {
    window.fastlyLog = []
    window.fastlyTokens = list
    window.fastlyIdp = provider
  }, [tokens, idp ?? null])
  await ctx.serve(responder)
}

export const requests = ctx => ctx.page.evaluate(() => window.fastlyLog)

export async function asUser (ctx, name = USER) {
  await ctx.addUser({ name })
  const home = `/home/${name}`
  return (argv, options = {}) => ctx.run(argv, { cwd: home, user: name, ...options, env: { HOME: home, ...(options.env ?? {}) } })
}

export const output = result => `${result.stdout}${result.stderr}`
