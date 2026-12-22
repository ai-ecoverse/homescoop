import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createNodeKernel } from 'slicc-kernel-jsh/node'

const here = path => fileURLToPath(new URL(path, import.meta.url))
const MODULES = here('../node_modules/')
const PACKAGES = {
  '@ai-ecoverse/wasi-impeccable': process.env.WASI_IMPECCABLE_PACKAGE ?? here('../../package/'),
  '@ai-ecoverse/wasm-curl': join(MODULES, '@ai-ecoverse/wasm-curl/'),
  '@ai-ecoverse/slicc-jsh': join(MODULES, '@ai-ecoverse/slicc-jsh/'),
}
const APP = '/home/app'
const CARD = `${APP}/src/StatusCard.vue`
const SESSIONS = `${APP}/node_modules/.impeccable-live`
const ENV = { HOME: '/home/user', IMPECCABLE_LIVE_VUE_COMPONENT: '1', IMPECCABLE_NO_TELEMETRY: '1', IMPECCABLE_NO_UPDATE_CHECK: '1' }
const SCRIPT = `<script setup>
import { ref } from 'vue'
const props = defineProps({ label: String })
const count = ref(0)
const increment = () => count.value++
</script>
`
const card = (classes, css) => `${SCRIPT}
<template>
  <section class="${classes}" @click="increment">
    <p>{{ label }}: {{ count }}</p>
  </section>
</template>

<style scoped>
${css}
</style>
`
const SOURCE = card('card', '.card { padding: 8px; color: #333; }')
const PROJECT = {
  'package.json': '{"name":"app","private":true,"type":"module"}\n',
  'PRODUCT.md': '# Product\n\nA status board for field researchers.\n',
  'DESIGN.md': '---\nname: Board\ndescription: Plain cards.\n---\n\nCalm.\n',
  'index.html': '<!doctype html>\n<html>\n  <body>\n    <div id="app"></div>\n  </body>\n</html>\n',
  'src/StatusCard.vue': SOURCE,
  '.impeccable/live/config.json': JSON.stringify({ files: ['index.html'], insertBefore: '</body>', commentSyntax: 'html' }),
}

async function mount (k, base, dest) {
  for (const entry of await readdir(base, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const file = join(entry.parentPath, entry.name)
    await k.writeFile(`${dest}/${relative(base, file)}`, await readFile(file))
  }
}

async function app ({ compiler = true } = {}) {
  const k = await createNodeKernel()
  for (const [name, base] of Object.entries(PACKAGES)) await mount(k, base, `/node_modules/${name}`)
  for (const [path, text] of Object.entries(PROJECT)) await k.writeFile(`${APP}/${path}`, text)
  if (compiler) {
    for (const name of await readdir(MODULES)) {
      if (!/^(\.|@ai-ecoverse$|slicc-kernel-)/.test(name)) await mount(k, join(MODULES, name), `${APP}/node_modules/${name}`)
    }
  }
  return k
}

const output = r => `status ${r.status}\n--- stdout\n${r.stdout}\n--- stderr\n${r.stderr}`
const run = (k, argv) => k.run(argv, { cwd: APP, env: ENV })
const text = async (k, path) => new TextDecoder().decode(await k.readFile(path))
async function names (k, path) {
  const r = await run(k, ['node', '-p', `JSON.stringify(require('node:fs').readdirSync(${JSON.stringify(path)}).sort())`])
  assert.equal(r.status, 0, output(r))
  return JSON.parse(r.stdout)
}

async function answer (k, args) {
  const r = await run(k, ['impeccable', ...args])
  assert.equal(r.status, 0, output(r))
  assert.equal(r.stderr, '', output(r))
  return JSON.parse(r.stdout)
}

const wrap = (k, id, ...more) =>
  answer(k, ['live-wrap', '--id', id, '--count', '2', '--classes', 'card', '--tag', 'section', '--file', 'src/StatusCard.vue', ...more])

test('live-wrap, live-accept and discard of a Vue component run the app\'s compiler through node', async () => {
  const k = await app()
  try {
    const wrapped = await wrap(k, 'ab12cd34')
    assert.equal(wrapped.previewMode, 'vue-component', JSON.stringify(wrapped))
    assert.equal(wrapped.previewFallback, undefined, JSON.stringify(wrapped))
    assert.equal(wrapped.sourceFile, 'src/StatusCard.vue')
    assert.equal(wrapped.file, 'node_modules/.impeccable-live/ab12cd34/manifest.json')
    assert.deepEqual(wrapped.propContract.find(p => p.prop === 'increment'), { prop: 'increment', expr: 'increment', kind: 'vue-handler' })
    assert.equal(await text(k, CARD), SOURCE, 'live-wrap leaves the source alone')
    assert.deepEqual(await names(k, `${SESSIONS}/ab12cd34`), ['manifest.json', 'v1.vue', 'v2.vue'])

    const v1 = `${SESSIONS}/ab12cd34/v1.vue`
    const seed = await text(k, v1)
    const chosen = seed
      .replace('class="card"', 'class="card chosen"')
      .replace('padding: 8px; color: #333;', 'padding: calc(var(--p-space, 8) * 1px); color: red;')
    await k.writeFile(`${SESSIONS}/ab12cd34/params.json`, JSON.stringify({ 1: [{ id: 'space', kind: 'range', default: 8 }] }))

    await k.writeFile(v1, chosen.replace(' @click="increment"', ''))
    const unbound = await answer(k, ['live-accept', '--id', 'ab12cd34', '--variant', '1'])
    assert.equal(unbound.handled, false, JSON.stringify(unbound))
    assert.equal(unbound.error, 'Vue variant removed or changed a binding, directive, or component; preserve component behavior')
    assert.equal(await text(k, CARD), SOURCE, 'a refused variant leaves the source alone')

    await k.writeFile(v1, chosen)
    const accepted = await answer(k, ['live-accept', '--id', 'ab12cd34', '--variant', '01', '--param-values', '{"space":23}'])
    assert.equal(accepted.handled, true, JSON.stringify(accepted))
    assert.equal(accepted.previewMode, 'vue-component')
    assert.deepEqual(accepted.css, { replaced: 1, appended: 0 })
    assert.deepEqual(accepted.verify, { clean: true, findings: [] })
    assert.equal(accepted.cleanupError, null)
    assert.equal(await text(k, CARD), card('card chosen', '.card { padding: calc(23 * 1px); color: red; }'))
    assert.deepEqual(await names(k, `${APP}/src`), ['StatusCard.vue'], 'no temporary file is left')
    assert.deepEqual(await names(k, SESSIONS), ['__vue_runtime.js'], 'the session is gone')
    const again = await answer(k, ['live-accept', '--id', 'ab12cd34', '--variant', '1'])
    assert.equal(again.alreadyApplied, true, JSON.stringify(again))

    await wrap(k, 'ff00aa11')
    const discarded = await answer(k, ['live-accept', '--id', 'ff00aa11', '--discard'])
    assert.equal(discarded.handled, true, JSON.stringify(discarded))
    assert.deepEqual(await names(k, SESSIONS), ['__vue_runtime.js'], 'the discarded session is gone')
  } finally {
    k.terminate()
  }
})

test('the live server compiles Vue variants before it publishes them, and live-poll accepts one', async () => {
  const k = await app()
  try {
    const { serverPort, serverToken: token } = await answer(k, ['live'])
    const page = async event => {
      const r = await run(k, ['curl', '-s', '-X', 'POST', '-H', 'Content-Type: application/json', '--data', JSON.stringify({ ...event, token }), '-w', '\n%{http_code}', `http://127.0.0.1:${serverPort}/events`])
      assert.equal(r.stdout.split('\n').at(-1), '200', output(r))
    }
    await page({ type: 'generate', id: 'ab12cd34', action: 'bolder', count: 2, pageUrl: 'http://localhost:5173/', element: { tagName: 'section', classes: ['card'], outerHTML: '<section class="card"></section>' } })
    const { scaffold } = await answer(k, ['live-poll', '--timeout=20000'])
    assert.equal(scaffold.previewMode, 'vue-component', JSON.stringify(scaffold))
    assert.equal(scaffold.file, 'node_modules/.impeccable-live/ab12cd34/manifest.json')

    const v2 = `${SESSIONS}/ab12cd34/v2.vue`
    const seed = await text(k, v2)
    const publish = () => run(k, ['impeccable', 'live-poll', '--reply', 'ab12cd34', 'done', '--file', scaffold.file])
    await k.writeFile(v2, seed.replace('</section>', ''))
    const refused = await publish()
    assert.equal(refused.status, 1, output(refused))
    assert.equal(refused.stdout, '', output(refused))
    assert.ok(refused.stderr.startsWith(`Reply failed: variant_compile_failed\n  ${v2} Element is missing end tag.\n`), output(refused))

    await k.writeFile(v2, seed.replace('#333', '#111'))
    const published = await publish()
    assert.equal(published.status, 0, output(published))
    assert.equal(JSON.parse(published.stdout).ok, true, output(published))

    await page({ type: 'accept', id: 'ab12cd34', variantId: '2' })
    const accepted = await answer(k, ['live-poll', '--timeout=20000'])
    assert.equal(accepted.type, 'accept', JSON.stringify(accepted))
    assert.equal(accepted._acceptResult.handled, true, JSON.stringify(accepted))
    assert.equal(accepted._acceptResult.previewMode, 'vue-component', JSON.stringify(accepted))
    assert.equal(await text(k, CARD), card('card', '.card { padding: 8px; color: #111; }'))
  } finally {
    await run(k, ['impeccable', 'live-server', 'stop']).catch(() => undefined)
    k.terminate()
  }
})

test('without the app\'s compiler a Vue selection falls back to the source preview', async () => {
  const k = await app({ compiler: false })
  try {
    const deferred = await wrap(k, 'ab12cd34', '--defer-source-write')
    assert.equal(deferred.previewMode, undefined, JSON.stringify(deferred))
    assert.equal(deferred.previewFallback.from, 'vue-component')
    assert.equal(deferred.previewFallback.error, 'unsupported_vue_component_preview')
    assert.match(deferred.previewFallback.reason, /^Cannot find module '@vue\/compiler-sfc'/)
    assert.equal(deferred.sourceWritten, false)
    assert.equal(await text(k, CARD), SOURCE)
  } finally {
    k.terminate()
  }
})
