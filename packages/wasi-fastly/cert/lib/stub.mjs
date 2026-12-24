// The far end for wasi-fastly's cert specs (ctx.serve): api.fastly.com as
// the specs need it, and every request logged in the page. accounts.fastly.com
// answers 500 and api.github.com / developer.fastly.com offer a newer CLI,
// so a build that asked them (upstream's OpenID Connect fetch before every
// API call, its update check) shows it in the output or the log.

export const USER = 'cone'
export const HOME = `/home/${USER}`
export const TOKEN = 'sealed-placeholder'
export const SERVICE_ID = 'SU1Z0isxPaozGVKXdv0eY'
export const COMPUTE_ID = 'CO1Z0isxPaozGVKXdv0eC'

// Runs in the page. Self-contained: no closures over this module.
function responder (req) {
  const header = name => (req.headers.find(([key]) => key.toLowerCase() === name) || [])[1] || ''
  const bytes = req.body instanceof Uint8Array ? req.body : new TextEncoder().encode(String(req.body || ''))
  const body = new TextDecoder().decode(bytes)
  const url = new URL(req.url)
  const entry = { method: req.method, url: req.url, key: header('fastly-key'), auth: header('authorization'), agent: header('user-agent'), type: header('content-type'), body }
  if (header('content-type').startsWith('multipart/')) {
    let binary = ''
    for (let at = 0; at < bytes.length; at += 32768) binary += String.fromCharCode(...bytes.subarray(at, at + 32768))
    entry.raw = btoa(binary)
  }
  window.fastlyLog.push(entry)
  const cert = window.fastlyCert || {}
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
  if (url.hostname === 'fastly-notification-relay.edgecompute.app') return { status: 204, statusText: 'No Content', headers: [], body: '' }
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
  if (req.method === 'GET' && url.pathname === '/service' && cert.pages) {
    const page = Number(url.searchParams.get('page') || '1')
    const last = cert.pages.length
    const link = (n, rel) => `<https://api.fastly.com/service?page=${n}&per_page=${url.searchParams.get('per_page')}>; rel="${rel}"`
    const links = [...(page < last ? [link(page + 1, 'next')] : []), link(last, 'last')]
    return { status: 200, statusText: 'OK', headers: [['content-type', 'application/json'], ['link', links.join(', ')]], body: cert.pages[page - 1] ?? '[]' }
  }
  if (req.method === 'GET' && url.pathname === '/service') return json(200, [service])
  if (cert.keys && req.method === 'GET' && url.pathname === '/ai-runtime-control/v1/keys') {
    const page = Number(url.searchParams.get('cursor') || '0')
    return json(200, { data: cert.keys[page] ?? [], meta: { next_cursor: page + 1 < cert.keys.length ? String(page + 1) : '', limit: 2, sort: 'created_at', total: cert.keys.flat().length } })
  }
  if (cert.keys && req.method === 'POST' && url.pathname === '/ai-runtime-control/v1/keys/vk-1/rotate') {
    return json(200, { ...cert.keys[0][0], expires_at: JSON.parse(body).expires_at ?? null, access_token: 'rotated-in-this-cert' })
  }
  const compute = '/service/CO1Z0isxPaozGVKXdv0eC'
  if (url.pathname.startsWith(`${compute}/`)) {
    const id = 'CO1Z0isxPaozGVKXdv0eC'
    const rest = url.pathname.slice(compute.length)
    const version = (number, active) => ({ number, service_id: id, active, locked: active, comment: '' })
    if (req.method === 'GET' && rest === '/details') return json(200, { id, name: 'cert-app', type: 'wasm', customer_id: 'c1', active_version: version(3, true), version: version(3, true), versions: [version(3, true)] })
    if (req.method === 'GET' && rest === '/version/3/package') return json(200, { id: 'pkg3', service_id: id, version: 3, metadata: { name: 'cert-app', language: 'rust', files_hash: cert.filesHash ?? 'a-different-package', size: 1 } })
    if (req.method === 'PUT' && rest === '/version/3/clone') return json(200, version(4, false))
    if (req.method === 'GET' && rest === '/version/4/domain') return json(200, [{ name: 'cert-app.edgecompute.app', service_id: id, version: 4 }])
    if (req.method === 'PUT' && rest === '/version/4/package') {
      if (cert.rejectPackage) return json(400, { msg: 'Bad request', detail: cert.rejectPackage })
      return json(200, { id: 'pkg4', service_id: id, version: 4, metadata: { name: 'cert-app', language: 'rust', size: bytes.length } })
    }
    if (req.method === 'PUT' && rest === '/version/4/activate') return json(200, version(4, true))
    if (req.method === 'POST' && rest === '/log_stream/managed/instance_output') return json(200, { service_id: id, kind: 'instance_output' })
    if (req.method === 'GET' && rest === '/log_stream/managed/instance_output' && cert.tail) {
      const { pieces, gapMs, next } = cert.tail
      const size = 16384
      const text = pieces.map(piece => piece + '\n'.repeat(size - new TextEncoder().encode(piece).length)).join('')
      class Trickle extends Uint8Array {
        static get [Symbol.species] () { return Uint8Array }
        slice (start, end) {
          const chunk = super.slice(start, end)
          const index = Math.floor(start / size)
          return new Promise(resolve => setTimeout(() => {
            window.fastlyPieces.push({ index, at: Date.now() })
            resolve(chunk)
          }, index === 0 ? 0 : gapMs))
        }
      }
      window.fastlyPieces = []
      const link = `<https://api.fastly.com${compute}/log_stream/managed/instance_output?from=${next}>; rel="next"`
      return { status: 200, statusText: 'OK', headers: [['content-type', 'application/x-ndjson'], ['link', link]], body: new Trickle(new TextEncoder().encode(text)) }
    }
    return json(404, { msg: `no ${req.method} ${url.pathname} in this cert` })
  }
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
    window.fastlyCert = {}
    window.fastlyPieces = []
  }, [tokens, idp ?? null])
  await ctx.serve(responder)
}

export const requests = ctx => ctx.page.evaluate(() => window.fastlyLog)

export const configure = (ctx, settings) => ctx.page.evaluate(value => { window.fastlyCert = value }, settings)

export const pieces = ctx => ctx.page.evaluate(() => window.fastlyPieces)

export async function asUser (ctx, name = USER) {
  await ctx.addUser({ name })
  const home = `/home/${name}`
  return (argv, options = {}) => ctx.run(argv, { cwd: home, user: name, ...options, env: { HOME: home, ...(options.env ?? {}) } })
}

export const output = result => `${result.stdout}${result.stderr}`
