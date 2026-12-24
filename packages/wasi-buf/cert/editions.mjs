const HOME = '/home/dev'
const APP = `${HOME}/editions`

const PET = `edition = "2026";

package acme.pet.v1;

message Pet {
  string name = 1;
  int32 age = 2 [features.field_presence = IMPLICIT];
}
`

const PLUGIN = `cat > request.bin
printf '\\020\\003\\030\\350\\007\\040\\352\\007\\172\\030\\012\\007pet.txt\\172\\015edition 2026\\n'
`

export default async function (ctx) {
  const { addUser, assert, read, readBytes, run, write } = ctx
  await addUser({ name: 'dev' })
  await write(`${APP}/buf.yaml`, 'version: v2\n')
  await write(`${APP}/acme/pet/v1/pet.proto`, PET)
  await write(`${APP}/plugin.sh`, PLUGIN)
  await write(`${APP}/buf.gen.yaml`, 'version: v2\nplugins:\n  - local: ["bash", "plugin.sh"]\n    out: gen\n')
  const buf = async (...args) => {
    const r = await run(['buf', ...args], { cwd: APP, user: 'dev' })
    assert.equal(r.status, 0, `buf ${args.join(' ')}: rc=${r.status}\n${r.stdout}${r.stderr}`)
    return r
  }

  const [file] = JSON.parse((await buf('build', '-o', '-#format=json')).stdout).file
  assert.equal(file.edition, 'EDITION_2026')
  assert.deepEqual(file.messageType[0].field.map(({ name, options }) => [name, options?.features?.fieldPresence]), [['name', undefined], ['age', 'IMPLICIT']])
  await buf('lint')
  await buf('format', '-d', '--exit-code')

  await buf('generate')
  assert.equal(await read(`${APP}/gen/pet.txt`), 'edition 2026\n')
  const request = await readBytes(`${APP}/request.bin`)
  assert.ok(request?.includes(Buffer.from([0x62, 8, ...Buffer.from('editions'), 0x70, 0xea, 0x07])), 'the plugin gets pet.proto as edition 2026')
  console.log('editions: buf builds, lints and formats a file in edition 2026, and buf generate hands it to a local plugin and writes the plugin\'s file')
}
