import { createSign, generateKeyPairSync } from 'node:crypto'

const b64url = value => Buffer.from(value).toString('base64url')

export function identityProvider () {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-key', alg: 'RS256', use: 'sig' }
  const jwt = claims => {
    const signing = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'test-key' }))}.${b64url(JSON.stringify(claims))}`
    return `${signing}.${createSign('RSA-SHA256').update(signing).sign(privateKey).toString('base64url')}`
  }
  const origin = 'https://accounts.fastly.com'
  return {
    jwk,
    metadata: { authorization_endpoint: `${origin}/realms/fastly/protocol/openid-connect/auth`, jwks_uri: `${origin}/realms/fastly/protocol/openid-connect/certs`, token_endpoint: `${origin}/realms/fastly/protocol/openid-connect/token` },
    accessToken: (extra = {}) => jwt({ azp: 'fastly-cli', aud: 'https://api.fastly.com', email: 'sso@example.invalid', exp: Math.floor(Date.now() / 1000) + 300, ...extra }),
  }
}
