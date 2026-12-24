const NET_MINOR = 64

export default async function (ctx) {
  const { assert, npmName, read, readBytes } = ctx
  const wasm = Buffer.from(await readBytes(`/node_modules/${npmName}/bin/buf.wasm`)).toString('latin1')
  const linked = new Map([...wasm.matchAll(/\ndep\t(\S+)\t(v\S+)\t/g)].map(m => [m[1], m[2]]))
  const net = linked.get('golang.org/x/net')
  assert.ok(Number(/^v0\.(\d+)\./.exec(net)?.[1]) >= NET_MINOR, `buf.wasm links golang.org/x/net ${net}, older than v0.${NET_MINOR}.0`)
  const notices = await read(`/node_modules/${npmName}/THIRD-PARTY-NOTICES.md`)
  const named = new Map([...notices.matchAll(/^## (\S+) (v\S+)$/gm)].map(m => [m[1], m[2]]))
  assert.ok(linked.size > 50, `${linked.size} modules`)
  assert.deepEqual([...linked].filter(([name, version]) => named.get(name) !== version), [], 'THIRD-PARTY-NOTICES.md has every module that buf.wasm links, at its version')
}
