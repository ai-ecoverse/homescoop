const USER = 'octo'
const HOME = `/home/${USER}`
const HOSTS = `${HOME}/.config/gh/hosts.yml`

async function responder (req) {
  const header = name => (req.headers.find(([key]) => key.toLowerCase() === name) || [])[1] || ''
  const url = new URL(req.url)
  const body = new TextDecoder().decode(req.body ?? new Uint8Array(0))
  const form = values => ({
    headers: [['content-type', 'application/x-www-form-urlencoded']],
    body: new URLSearchParams(values).toString(),
  })
  const log = window.ghLog
  if (url.hostname === 'github.com' && url.pathname === '/login/device/code') {
    return form({ device_code: 'cert-device', user_code: 'CERT-0000', verification_uri: 'https://github.com/login/device', interval: '1', expires_in: '300' })
  }
  if (url.hostname === 'github.com' && url.pathname === '/login/oauth/access_token') {
    const asked = new URLSearchParams(body)
    if (asked.get('grant_type') !== 'refresh_token') {
      window.ghRefresh = 'ghr_first'
      return form({ access_token: 'gho_first', token_type: 'bearer', scope: 'repo read:org gist', refresh_token: 'ghr_first', expires_in: '28800', refresh_token_expires_in: '15811200' })
    }
    log.exchanges.push(asked.get('refresh_token'))
    const known = asked.get('refresh_token') === window.ghRefresh
    if (known) window.ghRefresh = `ghr_after_${log.exchanges.length}`
    const next = window.ghRefresh
    await new Promise(resolve => setTimeout(resolve, 2000))
    if (!known) return form({ error: 'bad_refresh_token', error_description: 'The refresh token passed is incorrect or expired.' })
    return form({ access_token: 'gho_renewed', token_type: 'bearer', scope: 'repo read:org gist', refresh_token: next, expires_in: '28800', refresh_token_expires_in: '15811200' })
  }
  if (req.method === 'DELETE' && url.hostname === 'api.github.com' && /^\/applications\/[^/]+\/token$/.test(url.pathname)) {
    log.revoked.push(JSON.parse(body).access_token)
    return { status: 204, headers: [], body: '' }
  }
  if (url.hostname === 'api.github.com' && url.pathname === '/graphql') {
    return { headers: [['content-type', 'application/json']], body: '{"data":{"viewer":{"login":"octocat"}}}' }
  }
  log.api.push(`${url.hostname}${url.pathname} ${header('authorization')}`)
  return { headers: [['content-type', 'application/json']], body: '{"login":"octocat"}' }
}

export default async function (ctx) {
  const { assert, addUser, page, read, run, serve } = ctx
  await addUser({ name: USER })
  await page.evaluate(() => { window.ghLog = { exchanges: [], api: [], revoked: [] } })
  await serve(responder)
  const seen = async () => {
    const log = await page.evaluate(() => window.ghLog)
    await page.evaluate(() => { window.ghLog = { exchanges: [], api: [], revoked: [] } })
    return log
  }
  const env = { HOME, GH_NO_UPDATE_NOTIFIER: '1' }
  const gh = (argv, more = {}) => run(argv, { cwd: HOME, user: USER, ...more, env: { ...env, ...(more.env ?? {}) } })
  const output = result => `rc=${result.status}\n${result.stdout}${result.stderr}`

  const login = await gh(['gh', 'auth', 'login', '-w', '-p', 'https', '-h', 'github.com'], { stdin: 'y\n' })
  assert.equal(login.status, 0, output(login))
  const first = await read(HOSTS)
  assert.match(first, /refreshable_oauth_token:\n +access_token: gho_first\n +refresh_token: ghr_first\n/)
  const mode = await gh(['stat', '-c', '%a %U', HOSTS])
  assert.equal(mode.stdout, `600 ${USER}\n`, output(mode))
  await seen()

  const valid = await gh(['gh', 'api', 'user', '--jq', '.login'])
  assert.equal(valid.stdout, 'octocat\n', output(valid))
  assert.deepEqual(await seen(), { exchanges: [], api: ['api.github.com/user token gho_first'], revoked: [] })

  const past = (await read(HOSTS)).replace(/( expires_at: ).*/, '$1"2026-01-01T00:00:00Z"')
  const aged = await gh(['tee', HOSTS], { stdin: past })
  assert.equal(aged.status, 0, output(aged))
  assert.match(await read(HOSTS), / expires_at: "2026-01-01T00:00:00Z"/)

  const sealed = await gh(['gh', 'api', 'user', '--jq', '.login'], { env: { GH_TOKEN: 'sealed-placeholder' } })
  assert.equal(sealed.stdout, 'octocat\n', output(sealed))
  assert.deepEqual(await seen(), { exchanges: [], api: ['api.github.com/user token sealed-placeholder'], revoked: [] })

  const both = await gh(['bash', '-c', 'gh api user --jq .login & gh api user --jq .login & wait'])
  assert.equal(both.stdout, 'octocat\noctocat\n', output(both))
  assert.equal(both.stderr, '')
  assert.deepEqual(await seen(), {
    exchanges: ['ghr_first'],
    api: ['api.github.com/user token gho_renewed', 'api.github.com/user token gho_renewed'],
    revoked: [],
  })
  assert.match(await read(HOSTS), /access_token: gho_renewed\n +refresh_token: ghr_after_1\n/)

  const logout = await gh(['gh', 'auth', 'logout', '-h', 'github.com', '-u', 'octocat'])
  assert.equal(logout.status, 0, output(logout))
  assert.deepEqual(await seen(), { exchanges: [], api: [], revoked: ['gho_renewed'] })
  assert.doesNotMatch(await read(HOSTS), /gho_|ghr_/)
}
