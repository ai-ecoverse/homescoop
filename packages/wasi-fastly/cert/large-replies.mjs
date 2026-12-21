import { TOKEN, asUser, configure, output, requests, stub } from './lib/stub.mjs'

const PER_PAGE = 100
const TOTAL = 207
const READ = 65536

const service = n => {
  const id = `LS${String(n).padStart(4, '0')}${'x'.repeat(14)}`
  return {
    id,
    name: `cert-service-${n} · café ü → ✓`,
    type: n % 2 ? 'vcl' : 'wasm',
    version: n % 5,
    comment: `${n}:`.padEnd(1500, 'abcdefghijklmnopqrstuvwxyz0123456789 äöü€'),
    customer_id: 'c1',
    created_at: '2026-11-01T10:00:00Z',
    updated_at: '2026-11-02T10:00:00Z',
    versions: [{ number: n % 5, active: true, service_id: id }],
  }
}

export default async function (ctx) {
  const { assert } = ctx
  const fastly = await asUser(ctx, 'lister')
  const env = { FASTLY_API_TOKEN: TOKEN }
  const all = Array.from({ length: TOTAL }, (_, i) => service(i + 1))
  const pages = []
  for (let at = 0; at < all.length; at += PER_PAGE) pages.push(JSON.stringify(all.slice(at, at + PER_PAGE)))
  const sizes = pages.map(page => Buffer.byteLength(page))
  assert.ok(sizes[0] > 2 * READ && sizes[1] > 2 * READ, `pages of ${sizes.join(', ')} bytes`)
  const urls = pages.map((_, i) => `GET https://api.fastly.com/service?direction=ascend&page=${i + 1}&per_page=${PER_PAGE}&sort=created`)

  await stub(ctx)
  await configure(ctx, { pages })
  const list = await fastly(['fastly', 'service', 'list', '--json'], { env })
  assert.equal(list.status, 0, output(list))
  const got = JSON.parse(list.stdout)
  assert.equal(got.length, TOTAL)
  assert.deepEqual(
    got.map(s => [s.ServiceID, s.Name, s.Type, s.ActiveVersion, s.Comment]),
    all.map(s => [s.id, s.name, s.type, s.version, s.comment]),
    'every service of the three pages arrives whole, in order, its UTF-8 intact',
  )
  let seen = await requests(ctx)
  assert.deepEqual(seen.map(request => `${request.method} ${request.url}`), urls, 'one request per page, following the Link header')
  for (const request of seen) assert.equal(request.key, TOKEN, request.url)

  await stub(ctx)
  await configure(ctx, { pages })
  const table = await fastly(['fastly', 'service', 'list'], { env })
  assert.equal(table.status, 0, output(table))
  const rows = table.stdout.split('\n')
  assert.match(rows[0], /^NAME +ID +TYPE +ACTIVE VERSION +LAST EDITED \(UTC\)$/)
  assert.equal(rows.length, TOTAL + 2, `${rows.length} lines`)
  all.forEach((s, i) => assert.match(rows[i + 1], new RegExp(`^${s.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} +${s.id} +${s.type} +${s.version} +2026-11-02 10:00$`), `row ${i + 1}`))
  seen = await requests(ctx)
  assert.deepEqual(seen.map(request => `${request.method} ${request.url}`), urls)
  console.log(`large-replies: service list follows ${pages.length} pages of ${sizes.join(', ')} bytes, each body larger than two ${READ}-byte host reads, and prints all ${TOTAL} services whole (--json and the table)`)
}
