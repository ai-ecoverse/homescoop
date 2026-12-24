const USER = 'exty'
const HOME = `/home/${USER}`
const REMOTES = `${HOME}/remotes`
const INSTALLED = `${HOME}/.local/share/gh/extensions`
const TOKENS = ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN']

function responder (req) {
  const url = new URL(req.url)
  const json = (status, value) => ({ status, headers: [['content-type', 'application/json']], body: JSON.stringify(value) })
  if (url.hostname !== 'api.github.com') return json(502, { message: `no such host in this cert: ${url.hostname}` })
  const repo = /^\/repos\/cert\/(gh-(?:hello|other))(\/.*)?$/.exec(url.pathname)
  if (repo && !repo[2]) return json(200, { name: repo[1], full_name: `cert/${repo[1]}` })
  if (repo && repo[2] === `/contents/${repo[1]}`) return json(200, { name: repo[1], type: 'file' })
  return json(404, { message: 'Not Found' })
}

const script = (name, release) => [
  '#!/usr/bin/env bash',
  `case $1 in`,
  `  env) for v in GH_EXTENSION ${TOKENS.join(' ')}; do echo "$v=\${!v-unset}"; done; "$GH_PATH" version ;;`,
  '  ask) printf "name? "; read -r who; echo "hi $who" ;;',
  '  fail) echo "no luck" >&2; exit 3 ;;',
  '  wait) echo started; until [[ -e go ]]; do sleep 0.1; done; echo finished ;;',
  `  *) echo "${name} ${release}: $#"; printf "[%s]\\n" "$@" ;;`,
  'esac',
  '',
].join('\n')

export default async function (ctx) {
  const { addUser, assert, read, run, serve, write } = ctx
  await addUser({ name: USER })
  await serve(responder)
  const env = {
    HOME,
    GH_NO_UPDATE_NOTIFIER: '1',
    GH_NO_EXTENSION_UPDATE_NOTIFIER: '1',
    GIT_AUTHOR_NAME: 'cert',
    GIT_AUTHOR_EMAIL: 'cert@example.invalid',
    GIT_COMMITTER_NAME: 'cert',
    GIT_COMMITTER_EMAIL: 'cert@example.invalid',
    ...Object.fromEntries(TOKENS.map(name => [name, 'sealed-placeholder'])),
  }
  const output = result => `rc=${result.status}\n${result.stdout}${result.stderr}`
  const exec = (argv, more = {}) => run(argv, { cwd: HOME, user: USER, env, ...more })
  const ok = async (argv, more) => {
    const result = await exec(argv, more)
    assert.equal(result.status, 0, `${argv.join(' ')}: ${output(result)}`)
    return result.stdout
  }
  const bash = text => ok(['bash', '-ec', text])
  const publish = async (name, release) => {
    const dir = `${HOME}/work/gh-${name}`
    await write(`${HOME}/next`, script(name, release))
    await bash(`cat next > ${dir}/gh-${name}; chmod 755 ${dir}/gh-${name}; cd ${dir}; git add .; git commit -qm ${release}; git push -q ${REMOTES}/gh-${name}.git main`)
  }

  await bash(`mkdir -p ${REMOTES} work; git config --global url.file://${REMOTES}/.insteadOf https://github.com/cert/; for n in hello other; do git init -q --bare -b main ${REMOTES}/gh-$n.git; git init -q -b main work/gh-$n; done`)
  for (const name of ['hello', 'other']) {
    await publish(name, 'one')
    await ok(['gh', 'extension', 'install', `cert/gh-${name}`])
  }
  const listed = await ok(['gh', 'extension', 'list'])
  assert.deepEqual(listed.trim().split('\n').map(row => row.split('\t').slice(0, 2)), [['gh hello', 'cert/gh-hello'], ['gh other', 'cert/gh-other']])

  assert.equal(await ok(['gh', 'hello', 'a', 'b  c', '']), 'hello one: 3\n[a]\n[b  c]\n[]\n')
  const seen = (await ok(['gh', 'hello', 'env'])).split('\n')
  assert.deepEqual(seen.slice(0, 5), ['GH_EXTENSION=1', ...TOKENS.map(name => `${name}=unset`)], 'an extension gets no token')
  assert.match(seen[5], /^gh version /, 'GH_PATH starts gh')
  assert.equal(await ok(['gh', 'hello', 'ask'], { stdin: 'Ada\n' }), 'name? hi Ada\n')
  const failed = await exec(['gh', 'hello', 'fail'])
  assert.deepEqual([failed.status, failed.stdout, failed.stderr], [3, '', 'no luck\n'])
  assert.equal(
    await bash('gh hello wait > out & for i in {1..300}; do [[ "$(< out)" == started ]] && break; sleep 0.1; done; cat out; touch go; wait $!; cat out'),
    'started\nstarted\nfinished\n',
    'output shows while the extension runs',
  )

  const head = name => ok(['git', '-C', `${INSTALLED}/gh-${name}`, 'rev-parse', 'HEAD'])
  const before = { hello: await head('hello'), other: await head('other') }
  await publish('hello', 'two')
  await publish('other', 'two')
  await ok(['gh', 'extension', 'upgrade', 'hello'])
  assert.notEqual(await head('hello'), before.hello)
  assert.equal(await head('other'), before.other, 'only the named extension moves')
  assert.equal(await read(`${INSTALLED}/gh-other/gh-other`), script('other', 'one'))
  assert.equal(await ok(['gh', 'hello', 'x']), 'hello two: 1\n[x]\n')
  assert.equal(await ok(['gh', 'other', 'x']), 'other one: 1\n[x]\n')
}
