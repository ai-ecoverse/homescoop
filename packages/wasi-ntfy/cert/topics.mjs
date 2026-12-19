import { HOST, HOME, asUser, bounded, message, output, requests, stream, stub } from './lib/stub.mjs'

const TOKEN = 'tk_certhome0severaltopics000000'
const PRINT = 'printf "%s %s\\n" "$NTFY_TOPIC" "$NTFY_ID"'

export default async function (ctx) {
  const { assert, write } = ctx
  const ntfy = await asUser(ctx)
  const config = entries => write(`${HOME}/.config/ntfy/client.yml`, [`default-host: ${HOST}`, `default-token: ${TOKEN}`, ...entries, ''].join('\n'))
  const two = () => stream([message('t1', 1, 'one', { topic: 'a' }), message('t2', 2, 'two', { topic: 'b' })])
  await config([])

  await stub(ctx, [])
  const bare = await ntfy(['ntfy', 'sub', '--poll', 'a,b', PRINT])
  assert.notEqual(bare.status, 0, output(bare))
  assert.match(output(bare), /invalid topic name: a,b/)
  assert.equal((await requests(ctx)).length, 0)

  await stub(ctx, [two()])
  const url = await ntfy(['ntfy', 'sub', '--poll', `${HOST}/a,b`, PRINT])
  assert.equal(url.status, 0, output(url))
  assert.equal(url.stdout, 'a t1\nb t2\n')
  let seen = await requests(ctx)
  assert.deepEqual(seen.map(r => [r.url, r.auth]), [[`${HOST}/a,b/json?poll=1`, `Bearer ${TOKEN}`]])

  await config(['subscribe:', `  - topic: ${HOST}/a,b`, `    command: '${PRINT}'`])
  await stub(ctx, [two()])
  const entry = await ntfy(['ntfy', 'sub', '--from-config', '--poll'])
  assert.equal(entry.status, 0, output(entry))
  assert.equal(entry.stdout, 'a t1\nb t2\n')
  seen = await requests(ctx)
  assert.deepEqual(seen.map(r => [r.url, r.auth]), [[`${HOST}/a,b/json?poll=1`, `Bearer ${TOKEN}`]])

  await config(['subscribe:', '  - topic: builds', `    command: '${PRINT}'`, '  - topic: a,b', `    command: '${PRINT}'`])
  await stub(ctx, [stream([message('s1', 1, 'build', { topic: 'builds' })])])
  const stopped = await ntfy(bounded(['ntfy', 'sub', '--from-config']))
  assert.equal(stopped.status, 1, output(stopped))
  assert.match(output(stopped), /invalid topic name: a,b/)
  assert.equal(stopped.stdout, '')

  await write(`${HOME}/.config/ntfy/client.yml`, '')
}
