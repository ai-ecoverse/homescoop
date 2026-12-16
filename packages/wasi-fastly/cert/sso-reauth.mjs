import { identityProvider } from './lib/idp.mjs'
import { asUser, output, requests, stub } from './lib/stub.mjs'

const SENTINEL = 'piped-line-for-the-command'
const REDIRECT = 'http://localhost:8080/callback?code=the-code&session_state=s1'
const REFUSED = /Your auth token has expired and needs re-authentication\. The Fastly CLI for slicc does not sign in with SSO inside another command, because it would read the browser's redirect from that command's input\.\n/
const REMEDIATION = /^Log in again with 'fastly auth login --sso --token work', then run the command again\.$/m
const PROMPTS = /Do you want to continue|Redirect URL or code|following URL|failed to authenticate|failed to exchange/

export default async function (ctx) {
  const { assert } = ctx
  const fastly = await asUser(ctx, 'reauth')
  const config = '/home/reauth/.config/fastly/config.toml'
  const idp = identityProvider()
  const reset = () => stub(ctx, ['sso-api-token-0', 'sso-api-token-1'], idp)
  await reset()

  const login = await fastly(['fastly', 'auth', 'login', '--sso', '--token', 'work'], { stdin: `${REDIRECT}\n` })
  assert.equal(login.status, 0, output(login))
  assert.match(output(login), /Authenticated via SSO/)
  const exchanged = (await requests(ctx)).filter(request => request.url.endsWith('/token'))
  assert.deepEqual(exchanged.map(request => new URLSearchParams(request.body).get('code')), ['the-code'])
  const stored = await ctx.read(config)
  assert.match(stored, /type = "sso"/)
  assert.match(stored, /refresh_token = "refresh-1"/)

  const expireAccess = text => text
    .replace(/access_expires_at = "[^"]*"/, 'access_expires_at = "2000-01-01T00:00:00Z"')
    .replace(/api_token_expires_at = "[^"]*"/, 'api_token_expires_at = "2000-01-01T00:00:00Z"')
  const store = async text => {
    const written = await fastly(['bash', '-c', `cat > ${config}`], { stdin: text })
    assert.equal(written.status, 0, output(written))
    assert.equal(await ctx.read(config), text)
  }
  const piped = argv => fastly(['bash', '-c', `${argv}; echo "fastly exited $?"; cat`], { stdin: `${SENTINEL}\n` })

  for (const [name, text, grants] of [
    ['expired refresh token', expireAccess(stored).replace(/refresh_expires_at = "[^"]*"/, 'refresh_expires_at = "2000-01-01T00:00:00Z"'), []],
    ['rejected refresh token', expireAccess(stored).replace(/refresh_token = "refresh-1"/, 'refresh_token = "refresh-revoked"'), ['refresh_token']],
  ]) {
    await store(text)
    await reset()
    const list = await piped('fastly service list --json')
    assert.equal(list.status, 0, `${name}: ${output(list)}`)
    assert.ok(list.stdout.endsWith(`fastly exited 1\n${SENTINEL}\n`), `${name}: the piped line is left unread for cat: ${JSON.stringify(list.stdout)}`)
    assert.match(list.stderr, REFUSED, name)
    assert.match(list.stderr, REMEDIATION, name)
    assert.doesNotMatch(output(list), PROMPTS, name)

    for (const [flags, stdin] of [[['--auto-yes'], SENTINEL], [['--non-interactive'], SENTINEL], [['--auto-yes'], REDIRECT]]) {
      const what = `${name}: fastly service list ${flags.join(' ')} < ${stdin}`
      const result = await fastly(['fastly', 'service', 'list', '--json', ...flags], { stdin: `${stdin}\n` })
      assert.equal(result.status, 1, `${what}: ${output(result)}`)
      assert.match(result.stderr, REFUSED, what)
      assert.match(result.stderr, REMEDIATION, what)
      assert.doesNotMatch(output(result), PROMPTS, what)
      assert.ok(!output(result).includes(stdin), `${what}: stdin is not echoed`)
    }

    const terminal = await ctx.pty(['fastly', 'service', 'list', '--json'], { cwd: '/home/reauth', user: 'reauth', env: { HOME: '/home/reauth' }, timeoutMs: 30000 })
    const shown = terminal.out.replace(/\r/g, '')
    assert.equal(terminal.status, 1, `${name}: fastly service list at a terminal: status ${terminal.status}\n${shown}`)
    assert.match(shown, REFUSED, `${name}: at a terminal`)
    assert.match(shown, REMEDIATION, `${name}: at a terminal`)
    assert.doesNotMatch(shown, PROMPTS, `${name}: at a terminal`)

    const seen = await requests(ctx)
    assert.ok(seen.every(request => !request.body.includes(SENTINEL) && !request.url.includes(SENTINEL) && !request.body.includes('the-code')), `${name}: ${JSON.stringify(seen)}`)
    assert.deepEqual(seen.filter(request => request.url.endsWith('/token')).map(request => new URLSearchParams(request.body).get('grant_type')), [...grants, ...grants, ...grants, ...grants, ...grants], name)
    assert.ok(!seen.some(request => request.url.endsWith('/login-enhanced') || new URL(request.url).pathname === '/service'), `${name}: ${JSON.stringify(seen.map(request => request.url))}`)
    assert.equal(await ctx.read(config), text, `${name}: config.toml is unchanged`)
  }

  await store(expireAccess(stored))
  await reset()
  const renewed = await piped('fastly service list --json')
  assert.equal(renewed.status, 0, output(renewed))
  assert.ok(renewed.stdout.endsWith(`fastly exited 0\n${SENTINEL}\n`), `the piped line is left unread for cat: ${JSON.stringify(renewed.stdout)}`)
  assert.match(renewed.stdout, /cert-service for sso-api-token-1/)
  assert.doesNotMatch(output(renewed), PROMPTS)
  const seen = await requests(ctx)
  assert.deepEqual(seen.filter(request => request.url.endsWith('/token')).map(request => new URLSearchParams(request.body).get('refresh_token')), ['refresh-1'])
  assert.equal(seen.at(-1).key, 'sso-api-token-1')
  assert.match(await ctx.read(config), /refresh_token = "refresh-2"/)
}
