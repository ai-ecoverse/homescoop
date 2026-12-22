export default async function ({ run, write, read, assert }) {
  const H = '/home/impvue';
  const site = `${H}/site`;
  const SESSIONS = `${site}/node_modules/.impeccable-live`;
  const show = (label, r) => `${label} → rc=${r.status}\n--- stdout\n${r.stdout.slice(0, 1500)}\n--- stderr\n${r.stderr.slice(0, 1500)}`;
  const put = (path, text) => write(`${site.slice(1)}/${path}`, text);
  const imp = async (args, env = {}) => {
    const r = await run(['impeccable', ...args], { cwd: site, env: { HOME: H, IMPECCABLE_LIVE_VUE_COMPONENT: '1', IMPECCABLE_NO_TELEMETRY: '1', ...env } });
    assert.ok(!/Unknown command|panicked|wasm trap|unreachable/.test(r.stderr), show(args.join(' '), r));
    return r;
  };
  const json = async (args, env) => {
    const r = await imp(args, env);
    assert.equal(r.status, 0, show(args.join(' '), r));
    assert.equal(r.stderr, '', show(args.join(' '), r));
    return JSON.parse(r.stdout);
  };
  const ls = async (dir) => {
    const r = await run(['ls', '-A', dir], { cwd: H });
    assert.equal(r.status, 0, show(`ls ${dir}`, r));
    return r.stdout.split('\n').filter(Boolean).sort();
  };
  const MARKUP = '  <section class="card">\n    <p>{{ label }}</p>\n  </section>';
  const SOURCE = `<script setup>\ndefineProps({ label: String })\n</script>\n\n<template>\n${MARKUP}\n</template>\n\n<style scoped>\n.card { padding: 8px; }\n</style>\n`;
  const NO_NODE = /^Vue compiler unavailable: .+\. Install @vue\/compiler-sfc in the app\.$/;
  const session = async (id) => {
    await put(`node_modules/.impeccable-live/${id}/manifest.json`, `${JSON.stringify({
      id, count: 1, previewMode: 'vue-component', sourceFile: 'Card.vue', sourceStartLine: 6, sourceEndLine: 8, originalMarkup: MARKUP,
      previewScript: 'defineProps(["label"]);', componentDir: `node_modules/.impeccable-live/${id}`,
    })}\n`);
    await put(`node_modules/.impeccable-live/${id}/v1.vue`, `<script setup>\ndefineProps(["label"]);\n</script>\n<template>\n${MARKUP}\n</template>\n<style scoped>\n.card { padding: 23px; }\n</style>\n`);
  };
  await put('package.json', '{"name":"site","private":true,"type":"module"}\n');
  await put('Card.vue', SOURCE);

  const wrap = ['live-wrap', '--id', 'ab12cd34', '--count', '2', '--classes', 'card', '--tag', 'section', '--file', 'Card.vue', '--defer-source-write'];
  const plain = await json(wrap, { IMPECCABLE_LIVE_VUE_COMPONENT: '0' });
  assert.ok(!('previewFallback' in plain), JSON.stringify(plain));
  const fallback = await json(wrap);
  assert.ok(fallback.previewFallback, JSON.stringify(fallback));
  assert.deepEqual([fallback.previewFallback.from, fallback.previewFallback.error], ['vue-component', 'unsupported_vue_component_preview'], JSON.stringify(fallback));
  assert.match(fallback.previewFallback.reason, NO_NODE);
  delete fallback.previewFallback;
  assert.deepEqual(fallback, plain, 'without node the ordinary source preview is what live-wrap answers');
  assert.equal(await read(`${site}/Card.vue`), SOURCE);
  assert.deepEqual(await ls(site), ['Card.vue', 'package.json'], 'no session folder is left');

  await session('ab12cd34');
  const accept = await json(['live-accept', '--id', 'ab12cd34', '--variant', '1']);
  assert.deepEqual([accept.handled, accept.mode, accept.previewMode], [false, 'error', 'vue-component'], JSON.stringify(accept));
  assert.match(accept.error, NO_NODE);
  const params = await json(['live-accept', '--id', 'ab12cd34', '--variant', '1', '--param-values', '[8]']);
  assert.equal(params.error, 'Invalid Vue parameter values: expected a JSON object', JSON.stringify(params));
  for (const variant of ['0', '000']) {
    const r = await imp(['live-accept', '--id', 'ab12cd34', '--variant', variant]);
    assert.equal(r.status, 1, show(`--variant ${variant}`, r));
    assert.equal(r.stderr, 'Invalid --variant\n', show(`--variant ${variant}`, r));
  }
  assert.equal(await read(`${site}/Card.vue`), SOURCE, 'a refused variant leaves the source alone');
  assert.deepEqual(await ls(`${SESSIONS}/ab12cd34`), ['manifest.json', 'v1.vue'], 'and its preview files');

  await put('elsewhere/kept.txt', 'kept\n');
  await session('ff00aa11');
  const moved = await run(['mv', `${SESSIONS}/ff00aa11`, `${site}/elsewhere/ff00aa11`], { cwd: H });
  assert.equal(moved.status, 0, show('mv', moved));
  const linked = await run(['ln', '-s', `${site}/elsewhere/ff00aa11`, `${SESSIONS}/ff00aa11`], { cwd: H });
  assert.equal(linked.status, 0, show('ln -s', linked));
  const alias = await json(['live-accept', '--id', 'ff00aa11', '--discard']);
  assert.equal(alias.handled, false, JSON.stringify(alias));
  assert.equal(alias.error, 'Vue preview paths must be real session directories, not links', JSON.stringify(alias));
  assert.deepEqual(await ls(`${site}/elsewhere/ff00aa11`), ['manifest.json', 'v1.vue'], 'a linked session is not deleted through its link');

  const discard = await json(['live-accept', '--id', 'ab12cd34', '--discard']);
  assert.deepEqual([discard.handled, discard.previewMode], [true, 'vue-component'], JSON.stringify(discard));
  assert.deepEqual(await ls(SESSIONS), ['ff00aa11'], 'discard removes only its own session, without node');
  assert.equal(await read(`${site}/Card.vue`), SOURCE);
}
