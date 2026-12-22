const HOME = '/home/dev'
const APP = `${HOME}/app`

const KIND = `syntax = "proto3";

package acme.pet.v1;

option go_package = "example.com/acme/pet/v1;petv1";

enum PetKind {
  PET_KIND_UNSPECIFIED = 0;
  PET_KIND_CAT = 1;
}
`

const PET = `syntax = "proto3";

package acme.pet.v1;

import "acme/pet/v1/kind.proto";

option go_package = "example.com/acme/pet/v1;petv1";

message Pet {
  string name = 1;
  PetKind kind = 2;
}
`

async function images (req) {
  const url = new URL(req.url)
  window.bufFetches.push(url.pathname)
  let dir = await navigator.storage.getDirectory()
  for (const part of ['home', 'dev', 'app']) dir = await dir.getDirectoryHandle(part)
  const file = await (await dir.getFileHandle('image.binpb')).getFile()
  return { headers: [['content-type', 'application/octet-stream']], body: new Uint8Array(await file.arrayBuffer()) }
}

export default async function (ctx) {
  const { addUser, assert, page, read, run, serve, write } = ctx
  await addUser({ name: 'dev' })
  await write(`${APP}/buf.yaml`, 'version: v2\nmodules:\n  - path: proto\n')
  await write(`${APP}/proto/acme/pet/v1/kind.proto`, KIND)
  await write(`${APP}/proto/acme/pet/v1/pet.proto`, PET)
  const buf = (args, more = {}) => run(['buf', ...args], { cwd: APP, user: 'dev', ...more })
  const out = (r) => `rc=${r.status}\n${r.stdout}${r.stderr}`

  let r = await buf(['format', '--stdin-filepath', 'proto/acme/pet/v1/pet.proto'], { stdin: PET.replace('  string name = 1;', '      string name=1;') })
  assert.equal(r.status, 0, out(r))
  assert.equal(r.stdout, PET)
  assert.equal(await read(`${APP}/proto/acme/pet/v1/pet.proto`), PET)

  const plugin = (dir) => `plugins:\n  - local: protoc-gen-go\n    out: ${dir}\n    opt: paths=source_relative\n`
  await write(`${APP}/buf.gen.yaml`, `version: v2\n${plugin('typed')}inputs:\n  - directory: .\n    types:\n      - acme.pet.v1.Pet\n`)
  r = await buf(['generate'])
  assert.equal(r.status, 0, out(r))
  assert.match((await read(`${APP}/typed/acme/pet/v1/pet.pb.go`)) ?? '', /^type Pet struct \{$/m)
  assert.equal((await read(`${APP}/typed/acme/pet/v1/kind.pb.go`)) ?? '', '')

  r = await buf(['build', '-o', 'image.binpb'])
  assert.equal(r.status, 0, out(r))
  await page.evaluate(() => { window.bufFetches = [] })
  await serve(images)
  const image = '  - binary_image: http://files.test/image.binpb\n'
  await write(`${APP}/buf.gen.yaml`, `version: v2\n${plugin('fetched')}inputs:\n${image}    paths:\n      - acme/pet/v1/pet.proto\n${image}    paths:\n      - acme/pet/v1/kind.proto\n`)
  r = await buf(['generate'])
  assert.equal(r.status, 0, out(r))
  assert.match((await read(`${APP}/fetched/acme/pet/v1/pet.pb.go`)) ?? '', /^type Pet struct \{$/m)
  assert.match((await read(`${APP}/fetched/acme/pet/v1/kind.pb.go`)) ?? '', /^type PetKind int32$/m)
  assert.deepEqual(await page.evaluate(() => window.bufFetches), ['/image.binpb'])
}
