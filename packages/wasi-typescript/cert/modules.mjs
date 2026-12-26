const TEXT_MINOR = 39

export default async function (ctx) {
  const { assert, npmName, read, readBytes } = ctx
  const wasm = Buffer.from(await readBytes(`/node_modules/${npmName}/bin/tsc.wasm`)).toString('latin1')
  const linked = new Map([...wasm.matchAll(/\ndep\t(\S+)\t(v\S+)\t/g)].map(m => [m[1], m[2]]))
  const text = linked.get('golang.org/x/text')
  assert.ok(Number(/^v0\.(\d+)\./.exec(text)?.[1]) >= TEXT_MINOR, `tsc.wasm links golang.org/x/text ${text}, older than v0.${TEXT_MINOR}.0`)
  const notices = await read(`/node_modules/${npmName}/THIRD-PARTY-NOTICES.md`)
  const named = new Map([...notices.matchAll(/^## (\S+) (v\S+)$/gm)].map(m => [m[1], m[2]]))
  assert.deepEqual([...named].sort(), [...linked].sort(), 'THIRD-PARTY-NOTICES.md has the modules that tsc.wasm links, at their versions')
}
