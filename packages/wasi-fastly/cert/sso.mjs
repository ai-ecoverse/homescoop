// SSO (0005): fastly auth login --sso asks accounts.fastly.com for its
// OpenID Connect metadata, and with that unreachable stops before it reads
// stdin or opens anything. The cert's accounts.fastly.com answers 500, so
// this is the failing half of the flow; the whole login, with a signed JWT
// and the refresh, is in test/e2e/fastly.test.mjs.
import { asUser, output, requests, stub } from './lib/stub.mjs'

export default async function (ctx) {
  const { assert } = ctx
  const fastly = await asUser(ctx, 'sso')
  await stub(ctx)
  const login = await fastly(['fastly', 'auth', 'login', '--sso', '--token', 'work'], { stdin: 'http://localhost:8080/callback?code=unused\n' })
  assert.equal(login.status, 1, output(login))
  assert.match(output(login), /SSO authentication requires network access to the Fastly OIDC provider/)
  assert.doesNotMatch(output(login), /SSO is not available in the Fastly CLI for slicc/)
  const seen = await requests(ctx)
  assert.ok(seen.length > 0 && seen.every(request => new URL(request.url).hostname === 'accounts.fastly.com'), JSON.stringify(seen))
  assert.ok(seen.every(request => !request.url.endsWith('/token') && !request.url.endsWith('/login-enhanced')), 'nothing is exchanged')
}
