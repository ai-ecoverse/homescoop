import { COMPUTE_ID, TOKEN, asUser, configure, output, requests, stub } from './lib/stub.mjs'
import { computePackage, multipart, noise } from './lib/package.mjs'
import { agentPattern } from './lib/version.mjs'

const API = `https://api.fastly.com/service/${COMPUTE_ID}`
const RELAY = `https://fastly-notification-relay.edgecompute.app/cli/${COMPUTE_ID}/notify`
const MANIFEST = `manifest_version = 3\nname = "cert-app"\nlanguage = "rust"\nservice_id = "${COMPUTE_ID}"\n`
const LOOKUP = [
  `GET ${API}/details?filter%5Bversions.active%5D=true`,
  `GET ${API}/details`,
  `GET ${API}/version/3/package`,
]
const UPLOAD = [
  ...LOOKUP,
  `PUT ${API}/version/3/clone`,
  `GET ${API}/version/4/domain`,
  `PUT ${API}/version/4/package`,
]

export default async function (ctx) {
  const { assert, write } = ctx
  const fastly = await asUser(ctx, 'deployer')
  const app = '/home/deployer/app'
  const wasm = Buffer.concat([Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]), noise(192 * 1024)])
  const { tarball, filesHash } = computePackage('cert-app', { 'fastly.toml': MANIFEST, 'bin/main.wasm': wasm })
  assert.ok(tarball.length > 2 * 65536, `the package is ${tarball.length} bytes`)
  await write(`${app}/pkg/cert-app.tar.gz`, tarball)
  const env = { FASTLY_API_TOKEN: TOKEN }
  const deploy = (path = 'pkg/cert-app.tar.gz') => fastly(['fastly', 'compute', 'deploy', '--package', path], { cwd: app, env })
  const lines = seen => seen.map(request => `${request.method} ${request.url}`)
  const leftovers = () => fastly(['bash', '-c', 'shopt -s nullglob; echo /tmp/fastly.toml-*'])

  await stub(ctx)
  const done = await deploy()
  assert.equal(done.status, 0, output(done))
  assert.match(done.stdout, /^✓ Verifying fastly\.toml$/m)
  assert.match(done.stdout, /^✓ Uploading package$/m)
  assert.match(done.stdout, /^✓ Activating service \(version 4\)$/m)
  assert.ok(done.stdout.includes(`Manage this service at:\n\thttps://manage.fastly.com/configure/services/${COMPUTE_ID}\n`), done.stdout)
  assert.ok(done.stdout.includes('View this service at:\n\thttps://cert-app.edgecompute.app\n'), done.stdout)
  assert.ok(done.stdout.endsWith(`SUCCESS: Deployed package (service ${COMPUTE_ID}, version 4)\n`), done.stdout)
  let seen = await requests(ctx)
  assert.deepEqual(lines(seen), [...UPLOAD, `PUT ${API}/version/4/activate`, `POST ${RELAY}`, `GET ${API}/version/4/domain`])
  for (const request of seen.filter(request => new URL(request.url).hostname === 'api.fastly.com')) {
    assert.equal(request.key, TOKEN, request.url)
    assert.match(request.agent, agentPattern(), request.url)
  }
  const relay = seen.find(request => request.url === RELAY)
  assert.equal(relay.key, '', 'the token does not go to the notification relay')
  assert.equal(relay.auth, '')
  assert.deepEqual(JSON.parse(relay.body), { event: 'activate', status: 'success', payload: null })
  const upload = seen.find(request => request.method === 'PUT' && request.url === `${API}/version/4/package`)
  assert.match(upload.type, /^multipart\/form-data; boundary=/)
  const parts = multipart(upload.type, Buffer.from(upload.raw, 'base64'))
  assert.equal(parts.length, 1, JSON.stringify(parts.map(part => part.head)))
  assert.match(parts[0].head, /^Content-Disposition: form-data; name="package"; filename="cert-app\.tar\.gz"\r\n/)
  assert.equal(parts[0].body.length, tarball.length, 'the uploaded package has the tarball\'s size')
  assert.ok(parts[0].body.equals(tarball), 'the uploaded package is the tarball, byte for byte')
  assert.equal((await leftovers()).stdout, '\n', 'the package manifest is read from a temporary directory that is removed')

  await stub(ctx)
  await configure(ctx, { filesHash })
  const same = await deploy()
  assert.equal(same.status, 0, output(same))
  assert.match(output(same), new RegExp(`INFO: Skipping package deployment, local and service version are identical\\. \\(service ${COMPUTE_ID}, version 3\\)`))
  assert.deepEqual(lines(await requests(ctx)), LOOKUP, 'an unchanged package is not uploaded')

  await stub(ctx)
  await configure(ctx, { rejectPackage: 'cert: the package was refused' })
  const refused = await deploy()
  assert.equal(refused.status, 1, output(refused))
  assert.match(refused.stdout, /^✗ Uploading package$/m)
  assert.match(output(refused), /ERROR: the Fastly API returned 400 Bad Request: Bad request \(cert: the package was refused\)\./)
  assert.doesNotMatch(output(refused), /Activating service|SUCCESS/)
  seen = await requests(ctx)
  assert.deepEqual(lines(seen), UPLOAD, 'a refused upload is neither activated nor announced')

  await stub(ctx)
  const missing = await deploy('pkg/missing.tar.gz')
  assert.equal(missing.status, 1, output(missing))
  assert.match(output(missing), /ERROR: error extracting package 'pkg\/missing\.tar\.gz': error opening archive: open pkg\/missing\.tar\.gz: No such file or directory\./)
  assert.deepEqual(await requests(ctx), [], 'a missing package makes no request')
  assert.equal((await leftovers()).stdout, '\n')

  console.log(`deploy: compute deploy --package of a ${tarball.length}-byte package built elsewhere uploads it byte for byte to the cloned version 4 and activates it; an unchanged package is skipped, a refused upload is reported (rc 1) and not activated, a missing package makes no request`)
}
