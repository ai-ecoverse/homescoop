import { COMPUTE_ID, TOKEN, asUser, configure, pieces, requests, stub } from './lib/stub.mjs'

const FROM = 1767225600
const TO = FROM + 60
const NEXT = FROM + 120
const GAP_MS = 500
const KEEPALIVES = 10
const STREAM = `https://api.fastly.com/service/${COMPUTE_ID}/log_stream/managed/instance_output`

const log = (id, seq, stream, message) => ({ id, sequence_number: seq, stream, message, request_start_us: (FROM + 1) * 1e6 })

export default async function (ctx) {
  const { assert } = ctx
  const fastly = await asUser(ctx, 'tailer')
  const batches = [
    { batch_id: 'b1', logs: [log('req-aaaa-1111', 2, 'stderr', 'first request, second line'), log('req-aaaa-1111', 1, 'stdout', 'first request, first line')] },
    { batch_id: 'b2', logs: [log('req-bbbb-2222', 1, 'stdout', 'second request')] },
    { batch_id: 'b3', logs: [log('req-cccc-3333', 1, 'stdout', 'third request, its only line')] },
  ]
  const sent = [...batches.map(batch => JSON.stringify(batch)), ...Array(KEEPALIVES).fill('')]
  await stub(ctx)
  await configure(ctx, { tail: { pieces: sent, gapMs: GAP_MS, next: NEXT } })
  const script = [
    `fastly log-tail --service-id ${COMPUTE_ID} --from ${FROM} --to ${TO} --search-padding 0s --sort-buffer 100ms > tail.out 2>&1 &`,
    'pid=$!',
    'for i in $(seq 400); do [[ "$(< tail.out)" == *"its only line"* ]] && break; sleep 0.05; done',
    'kill -0 $pid 2>/dev/null && echo "still reading the stream"',
    'wait $pid',
    'echo "log-tail exited $?"',
    'cat tail.out',
  ].join('\n')
  const tail = await fastly(['bash', '-c', script], { env: { FASTLY_API_TOKEN: TOKEN } })
  assert.equal(tail.status, 0, tail.stderr)
  assert.equal(tail.stdout, [
    'still reading the stream',
    'log-tail exited 0',
    `INFO: Managed logging enabled on service ${COMPUTE_ID}`,
    '',
    'stdout | req-aaaa | first request, first line',
    'stderr | req-aaaa | first request, second line',
    'stdout | req-bbbb | second request',
    'stdout | req-cccc | third request, its only line',
    `INFO: Reached window: ${NEXT} which is newer than the requested 'to': ${TO}`,
    '',
  ].join('\n'), 'every batch is printed while the response body is still open, then log-tail stops at --to')
  const seen = await requests(ctx)
  assert.deepEqual(seen.map(request => `${request.method} ${request.url}`), [`POST ${STREAM}`, `GET ${STREAM}?from=${FROM}`], 'one long-lived GET carries every batch')
  for (const request of seen) assert.equal(request.key, TOKEN, request.url)
  const released = await pieces(ctx)
  assert.deepEqual(released.map(piece => piece.index), sent.map((_, i) => i), 'log-tail reads the body piece by piece to its end')
  const span = released.at(-1).at - released[0].at
  assert.ok(span >= (sent.length - 1) * GAP_MS, `the body stayed open for ${span} ms`)
  console.log(`log-tail: one GET whose body arrives in ${sent.length} pieces over ${span} ms; each batch is printed, sorted by sequence, while the body is still open, and log-tail stops at --to`)
}
