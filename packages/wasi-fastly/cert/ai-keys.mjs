import { TOKEN, asUser, configure, output, requests, stub } from './lib/stub.mjs'

const KEYS = 'https://api.fastly.com/ai-runtime-control/v1/keys'

const item = n => ({ id: `vk-${n}`, name: `cert-key-${n}`, model: 'cert-model', provider: 'cert-provider', created_by: 'Cert', created_at: '2026-12-01T10:00:00Z' })

export default async function (ctx) {
  const { assert } = ctx
  const fastly = await asUser(ctx, 'keys')
  const env = { FASTLY_API_TOKEN: TOKEN }
  const keys = (...args) => fastly(['fastly', 'ai-runtime-control', 'key', ...args], { env })

  await stub(ctx)
  await configure(ctx, { keys: [[item(1), item(2)], [item(3)]] })
  const rotated = await keys('rotate', '--key-id', 'vk-1', '--json')
  assert.equal(rotated.status, 0, output(rotated))
  assert.equal(JSON.parse(rotated.stdout).id, 'vk-1')
  let seen = await requests(ctx)
  assert.deepEqual(seen.map(request => `${request.method} ${request.url} ${request.body.trim()}`), [`POST ${KEYS}/vk-1/rotate {}`])
  assert.equal(seen[0].key, TOKEN)

  await stub(ctx)
  await configure(ctx, { keys: [[item(1), item(2)], [item(3)]] })
  const list = await keys('list')
  assert.equal(list.status, 0, output(list))
  assert.deepEqual(list.stdout.trimEnd().split('\n').map(row => row.split(/ {2,}/)[0]), ['ID', 'vk-1', 'vk-2', 'vk-3'], list.stdout)
  seen = await requests(ctx)
  assert.deepEqual(seen.map(request => `${request.method} ${request.url}`), [`GET ${KEYS}`, `GET ${KEYS}?cursor=1`])
  for (const request of seen) assert.equal(request.key, TOKEN, request.url)

  await stub(ctx)
  const limited = await keys('list', '--limit', '1')
  assert.equal(limited.status, 1, output(limited))
  assert.match(output(limited), /unknown long flag '--limit'/)
  assert.deepEqual(await requests(ctx), [])
}
