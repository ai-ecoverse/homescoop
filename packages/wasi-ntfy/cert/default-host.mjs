import { HOME, asUser, bounded, requests, stub } from './lib/stub.mjs'
import { CASES, check } from './lib/hosts.mjs'

export default async function (ctx) {
  const { assert, write } = ctx
  const ntfy = await asUser(ctx)
  const io = {
    assert,
    config: text => write(`${HOME}/.config/ntfy/client.yml`, text),
    serve: plan => stub(ctx, plan),
    run: (argv, env, streaming) => ntfy(streaming ? bounded(argv) : argv, { env }),
    requests: () => requests(ctx),
  }
  for (const c of CASES) await check(io, c)
  await write(`${HOME}/.config/ntfy/client.yml`, '')
}
