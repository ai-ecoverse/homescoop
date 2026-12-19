import { HOST, UNAUTHORIZED, open, published, stream } from './stub.mjs'

export const GATEWAY = 'tk_certhome0gatewaydefault00000'
export const OWN = 'tk_certhome0explicitowntoken000'
export const ENTRY = 'tk_certhome0entryowntoken000000'

const bearer = token => `Bearer ${token}`
const basic = (user, pass) => `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`
const WITH_TOKEN = `default-host: ${HOST}\ndefault-token: ${GATEWAY}\n`
const WITH_USER = `default-host: ${HOST}\ndefault-user: phil\ndefault-password: s3cret\n`
const NO_HOST = `default-token: ${GATEWAY}\n`
const ENTRIES = [
  `default-host: ${HOST}`,
  `default-token: ${GATEWAY}`,
  'subscribe:',
  '  - topic: builds',
  '  - topic: https://other.test/deploys',
  `    token: ${ENTRY}`,
  '  - topic: https://third.test/logs',
  '  - topic: https://other.test/basic',
  '    user: phil',
  '    password: s3cret',
  '',
].join('\n')

const pub = (name, config, argv, seen, env) => ({ name, config, argv: ['ntfy', 'pub', ...argv], env, plan: [published('p1', 'hi')], status: 0, seen })
const poll = (name, config, argv, seen, env) => ({ name, config, argv: ['ntfy', 'sub', '--poll', ...argv], env, plan: seen.map(() => stream([])), status: 0, seen })

export const CASES = [
  pub('pub, topic on the default host', WITH_TOKEN, ['alerts', 'hi'], [[`${HOST}/alerts`, bearer(GATEWAY)]]),
  pub('pub, default host in capitals with a trailing dot', WITH_TOKEN, ['https://NTFY.TEST./alerts', 'hi'], [['https://ntfy.test./alerts', bearer(GATEWAY)]]),
  pub('pub, default host with its port 443', WITH_TOKEN, ['https://ntfy.test:443/alerts', 'hi'], [[`${HOST}/alerts`, bearer(GATEWAY)]]),
  pub('pub, another host', WITH_TOKEN, ['https://other.test/alerts', 'hi'], [['https://other.test/alerts', '']]),
  pub('pub, another port', WITH_TOKEN, ['https://ntfy.test:8443/alerts', 'hi'], [['https://ntfy.test:8443/alerts', '']]),
  pub('pub, another scheme', WITH_TOKEN, ['http://ntfy.test/alerts', 'hi'], [['http://ntfy.test/alerts', '']]),
  pub('pub, look-alike host', WITH_TOKEN, ['https://ntfy.test.evil.test/alerts', 'hi'], [['https://ntfy.test.evil.test/alerts', '']]),
  pub('pub, default host as the user part of another host', WITH_TOKEN, ['https://ntfy.test@evil.test/alerts', 'hi'], [['https://ntfy.test@evil.test/alerts', basic('ntfy.test', '')]]),
  pub('pub --wait-cmd, another host', WITH_TOKEN, ['--wait-cmd', 'https://other.test/alerts', 'sh', '-c', 'exit 0'], [['https://other.test/alerts', '']]),
  pub('pub --token, another host', WITH_TOKEN, ['--token', OWN, 'https://other.test/alerts', 'hi'], [['https://other.test/alerts', bearer(OWN)]]),
  pub('pub with NTFY_TOKEN, another host', WITH_TOKEN, ['https://other.test/alerts', 'hi'], [['https://other.test/alerts', bearer(OWN)]], { NTFY_TOKEN: OWN }),
  pub('pub with NTFY_USER, another host', WITH_TOKEN, ['https://other.test/alerts', 'hi'], [['https://other.test/alerts', basic('kim', 'pa55')]], { NTFY_USER: 'kim:pa55' }),
  pub('pub, default-user on the default host', WITH_USER, ['alerts', 'hi'], [[`${HOST}/alerts`, basic('phil', 's3cret')]]),
  pub('pub, default-user and another host', WITH_USER, ['https://other.test/alerts', 'hi'], [['https://other.test/alerts', '']]),
  pub('pub, default-token without default-host', NO_HOST, ['alerts', 'hi'], [['https://ntfy.sh/alerts', '']]),
  poll('sub --poll, topic on the default host', WITH_TOKEN, ['alerts'], [[`${HOST}/alerts/json?poll=1`, bearer(GATEWAY)]]),
  poll('sub --poll, another host', WITH_TOKEN, ['https://other.test/alerts'], [['https://other.test/alerts/json?poll=1', '']]),
  poll('sub --poll --token, another host', WITH_TOKEN, ['--token', OWN, 'https://other.test/alerts'], [['https://other.test/alerts/json?poll=1', bearer(OWN)]]),
  poll('sub --poll with NTFY_TOKEN, another host', WITH_TOKEN, ['https://other.test/alerts'], [['https://other.test/alerts/json?poll=1', bearer(OWN)]], { NTFY_TOKEN: OWN }),
  {
    name: 'sub, topic on the default host',
    config: WITH_TOKEN,
    argv: ['ntfy', 'sub', 'alerts', 'echo ran'],
    stream: true,
    plan: [UNAUTHORIZED],
    status: 1,
    seen: [[`${HOST}/alerts/json`, bearer(GATEWAY)]],
  },
  {
    name: 'sub, another host',
    config: WITH_TOKEN,
    argv: ['ntfy', 'sub', 'https://other.test/alerts', 'echo ran'],
    stream: true,
    plan: [UNAUTHORIZED],
    status: 1,
    seen: [['https://other.test/alerts/json', '']],
  },
  poll('sub --from-config --poll, entries with and without their own token', ENTRIES, ['--from-config', 'https://fourth.test/cli'], [
    [`${HOST}/builds/json?poll=1`, bearer(GATEWAY)],
    ['https://other.test/deploys/json?poll=1', bearer(ENTRY)],
    ['https://third.test/logs/json?poll=1', ''],
    ['https://other.test/basic/json?poll=1', basic('phil', 's3cret')],
    ['https://fourth.test/cli/json?poll=1', ''],
  ]),
  {
    name: 'sub --from-config, entries with and without their own token',
    config: ENTRIES,
    argv: ['ntfy', 'sub', '--from-config'],
    stream: true,
    plan: [1, 2, 3, 4].map(() => stream([open(100)])),
    status: 1,
    sorted: true,
    seen: [
      [`${HOST}/builds/json`, bearer(GATEWAY)],
      ['https://other.test/basic/json', basic('phil', 's3cret')],
      ['https://other.test/deploys/json', bearer(ENTRY)],
      ['https://third.test/logs/json', ''],
    ],
  },
]

export async function check (io, c) {
  await io.config(c.config)
  await io.serve(c.plan)
  const result = await io.run(c.argv, c.env ?? {}, c.stream === true)
  io.assert.equal(result.status, c.status, `${c.name}: ${result.stdout}${result.stderr}`)
  let seen = (await io.requests()).map(r => [r.url, r.auth])
  if (c.sorted) seen = seen.slice(0, c.seen.length).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  io.assert.deepEqual({ case: c.name, seen }, { case: c.name, seen: c.seen })
}
