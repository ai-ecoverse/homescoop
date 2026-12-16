import { SERVICE_ID, TOKEN, asUser, output, requests, stub } from './lib/stub.mjs'

const BACKEND = `https://api.fastly.com/service/${SERVICE_ID}/version/4/backend`
const VERSION = `https://api.fastly.com/service/${SERVICE_ID}/version/4`

export default async function (ctx) {
  const { assert } = ctx
  const fastly = await asUser(ctx, 'backends')
  const env = { FASTLY_API_TOKEN: TOKEN }
  const create = ['fastly', 'service', 'backend', 'create', '--service-id', SERVICE_ID, '--version', '4', '--name', 'origin', '--address', 'origin.example.com']

  await stub(ctx)
  const pq = await fastly([...create, '--ssl-enable-pq-kex', 'true'], { env })
  assert.equal(pq.status, 0, output(pq))
  assert.match(pq.stdout, new RegExp(`Created backend origin \\(service ${SERVICE_ID} version 4\\)`))
  let seen = await requests(ctx)
  assert.deepEqual(seen.map(request => `${request.method} ${request.url}`), [`GET ${VERSION}`, `POST ${BACKEND}`])
  for (const request of seen) assert.equal(request.key, TOKEN, request.url)
  assert.match(seen[1].type, /^application\/json/)
  const sent = JSON.parse(seen[1].body)
  assert.equal(sent.name, 'origin')
  assert.equal(sent.address, 'origin.example.com')
  assert.equal(sent.ssl_enable_pq_kex, true)

  await stub(ctx)
  const off = await fastly([...create, '--ssl-enable-pq-kex', 'false'], { env })
  assert.equal(off.status, 0, output(off))
  seen = await requests(ctx)
  assert.equal(seen.length, 2, JSON.stringify(seen))
  assert.equal(JSON.parse(seen[1].body).ssl_enable_pq_kex, false)

  await stub(ctx)
  const platform = await fastly([...create, '--ssl-enable-pq-kex', 'default'], { env })
  assert.equal(platform.status, 0, output(platform))
  seen = await requests(ctx)
  assert.equal(seen.length, 2, JSON.stringify(seen))
  assert.ok(!('ssl_enable_pq_kex' in JSON.parse(seen[1].body)), seen[1].body)

  await stub(ctx)
  const bad = await fastly([...create, '--ssl-enable-pq-kex', 'yes'], { env })
  assert.equal(bad.status, 1, output(bad))
  assert.match(output(bad), /'ssl-enable-pq-kex' flag must be one of the following \[default, true, false\]/)
  seen = await requests(ctx)
  assert.deepEqual(seen.map(request => `${request.method} ${request.url}`), [`GET ${VERSION}`])
}
