import { HOST, HOME, asUser, output, published, requests, stub } from './lib/stub.mjs'

const OTHER = 'https://other.test'
const GATEWAY = 'tk_certhome0gatewaytoken0000000'

export default async function (ctx) {
  const { assert, write } = ctx
  const ntfy = await asUser(ctx)
  await write(`${HOME}/.config/ntfy/client.yml`, `default-host: ${HOST}\ndefault-token: ${GATEWAY}\n`)

  await stub(ctx, [published('o1', 'bare')])
  const bare = await ntfy(['ntfy', 'pub', `${OTHER}/alerts`, 'bare'])
  assert.equal(bare.status, 0, output(bare))
  let seen = await requests(ctx)
  assert.equal(seen.length, 1)
  assert.equal(seen[0].url, `${OTHER}/alerts`)
  assert.equal(seen[0].auth, `Bearer ${GATEWAY}`)

  await stub(ctx, [published('o2', 'own')])
  const own = await ntfy(['ntfy', 'pub', '--token', 'tk_certhome0otherserver00000000', `${OTHER}/alerts`, 'own'])
  assert.equal(own.status, 0, output(own))
  seen = await requests(ctx)
  assert.equal(seen.length, 1)
  assert.equal(seen[0].auth, 'Bearer tk_certhome0otherserver00000000')

  await write(`${HOME}/other.yml`, `default-host: ${OTHER}\n`)
  await stub(ctx, [published('o3', 'none')])
  const none = await ntfy(['ntfy', 'pub', '--config', `${HOME}/other.yml`, 'alerts', 'none'])
  assert.equal(none.status, 0, output(none))
  seen = await requests(ctx)
  assert.equal(seen.length, 1)
  assert.equal(seen[0].url, `${OTHER}/alerts`)
  assert.equal(seen[0].auth, '')

  await write(`${HOME}/.config/ntfy/client.yml`, '')
}
