export default async function ({ run, write, read, assert }) {
  const H = '/home/impboot';
  const site = `${H}/site`;
  const bare = `${H}/bare`;
  const tools = `${H}/tools`;
  await write(`${site.slice(1)}/.impeccable/config.json`, '{"updateCheck":false,"buildPath":"code"}\n');
  await write(`${site.slice(1)}/PRODUCT.md`, '# App\n\n## Platform\nweb\n');
  await write(`${site.slice(1)}/DESIGN.md`, '# Design\n');
  await write(`${site.slice(1)}/comps/.keep`, '');
  await write(`${bare.slice(1)}/.keep`, '');
  await write(`${tools.slice(1)}/cwebp`, '#!/bin/sh\n');
  await write(`${tools.slice(1)}/ffmpeg`, '#!/bin/sh\n');
  const show = (label, r) => `${label} → rc=${r.status}\n--- stdout\n${r.stdout.slice(0, 3000)}\n--- stderr\n${r.stderr.slice(0, 1500)}`;
  const quiet = { HOME: H, IMPECCABLE_NO_UPDATE_CHECK: '1', IMPECCABLE_NO_STALENESS_CHECK: '1', IMPECCABLE_NO_TELEMETRY: '1' };
  const imp = async (label, args, env = {}, cwd = site) => {
    const r = await run(['impeccable', ...args], { cwd, env: { ...quiet, ...env } });
    assert.ok(!/Unknown command|Unknown option|panicked|wasm trap|unreachable|not supported by WASI/.test(r.stderr), show(label, r));
    assert.equal(r.status, 0, show(label, r));
    assert.equal(r.stderr, '', show(label, r));
    return r;
  };
  const resolved = (label, r) => {
    const m = /^RESOLVED_CONTEXT: (\{.*\})$/m.exec(r.stdout);
    assert.ok(m, show(label, r));
    return JSON.parse(m[1]);
  };
  const has = (r, prefix) => r.stdout.split('\n').some((l) => l.startsWith(prefix));
  const KEY = { OPENAI_API_KEY: 'sk-cert-not-a-key' };
  const IMAGE_GEN = 'IMAGE_GEN_AVAILABLE: Prefer a harness-native image tool whenever one exists. OpenAI fallback is `impeccable generate-image --prompt-file <prompt.txt> --out <file>` (';
  const FOUND = 'IMAGE_TOOLS: available image converters on this machine: cwebp, ffmpeg. Use the first suitable one; never probe again this session.\n';
  const NONE = 'IMAGE_TOOLS: no image converter found (cwebp, sips, magick, ffmpeg). Ship PNG output unconverted rather than probing per image.\n';

  const boot = await imp('context', ['context'], KEY);
  for (const prefix of ['IMAGE_TOOLS:', 'BUILD_PATH_DEFAULT:']) {
    assert.ok(!has(boot, prefix), `${prefix}\n${show('context', boot)}`);
  }
  assert.deepEqual(resolved('context', boot), {
    projectRoot: site,
    productPath: 'PRODUCT.md',
    designPath: 'DESIGN.md',
    hasVisualImplementation: false,
    platform: 'web',
    buildPath: 'code (.impeccable/config.json)',
  }, show('context', boot));
  assert.ok(has(boot, IMAGE_GEN), show('context', boot));
  const unasked = (label, r) => {
    for (const prefix of ['AUTONOMY_DIRECTIVE_CHECK:', 'SUBAGENT_AUTHORIZATION:']) {
      assert.ok(!has(r, prefix), `${prefix}\n${show(label, r)}`);
    }
    assert.doesNotMatch(r.stdout.toLowerCase(), /ignore harness|without re-asking/, show(label, r));
  };
  unasked('context', boot);

  const polish = await imp('context --command polish', ['context', '--command', 'polish'], KEY);
  for (const prefix of ['IMAGE_GEN_AVAILABLE:', 'AUTONOMY_DIRECTIVE_CHECK:', 'SUBAGENT_AUTHORIZATION:', 'IMAGE_TOOLS:', 'INSTRUMENTS:']) {
    assert.ok(!has(polish, prefix), `${prefix}\n${show('context --command polish', polish)}`);
  }
  assert.match(polish.stdout, /^RESOLVED_CONTEXT: /m, show('context --command polish', polish));
  const critique = await imp('context --command=critique', ['context', '--command=critique'], KEY);
  unasked('context --command=critique', critique);
  assert.ok(!has(critique, 'IMAGE_GEN_AVAILABLE:'), show('context --command=critique', critique));
  const init = await imp('context --command init', ['context', '--command', 'init'], KEY);
  unasked('context --command init', init);
  assert.ok(has(init, IMAGE_GEN), show('context --command init', init));

  const plain = await imp('context (no PRODUCT.md, no target)', ['context'], {}, bare);
  assert.deepEqual(resolved('context (no PRODUCT.md, no target)', plain), { projectRoot: bare, hasVisualImplementation: false }, show('context (no PRODUCT.md, no target)', plain));
  assert.ok(!has(plain, 'IMAGE_TOOLS:'), show('context (no PRODUCT.md, no target)', plain));

  const fake = { IMPECCABLE_IMAGE_GEN_FAKE: '1' };
  const found = await imp('generate-image (tools on PATH)', ['generate-image', '--prompt', 'a calm hero', '--out', 'comps/a.png'], { ...fake, PATH: `/usr/bin:${tools}:/bin` });
  assert.equal(found.stdout, `IMAGE: comps/a.png (1536x1024, fake synthetic comp, $0.00, no API call)\n${FOUND}`, show('generate-image (tools on PATH)', found));
  const none = await imp('generate-image (no tools on PATH)', ['generate-image', '--prompt', 'a calm hero', '--out', 'comps/b.png'], { ...fake, PATH: `/nowhere:${H}/bare` });
  assert.equal(none.stdout, `IMAGE: comps/b.png (1536x1024, fake synthetic comp, $0.00, no API call)\n${NONE}`, show('generate-image (no tools on PATH)', none));
  const embed = await imp('embed-prompt comps/a.png', ['embed-prompt', 'comps/a.png', '--prompt', 'again'], { PATH: `${tools}:/usr/bin` });
  assert.equal(embed.stdout, `EMBEDDED: comps/a.png (png tEXt, 5 chars)\n${FOUND}`, show('embed-prompt comps/a.png', embed));
  assert.notEqual(await read(`${site}/comps/a.png`), null, 'comps/a.png');

  const offline = { IMPECCABLE_OFFLINE: '1' };
  const gen = '- IMAGE_GEN_AVAILABLE: Prefer a harness-native image tool whenever one exists. OpenAI fallback is `impeccable generate-image --prompt "..." --out <file>` (';
  const surface = await imp('concept-seed --scope surface', ['concept-seed', '--scope', 'surface'], { ...offline, ...KEY });
  assert.match(surface.stdout, /^PRESENTATION /m, show('concept-seed --scope surface', surface));
  assert.ok(surface.stdout.trimEnd().split('\n').at(-1).startsWith(gen), show('concept-seed --scope surface', surface));
  const direction = await imp('concept-seed --scope direction', ['concept-seed', '--scope', 'direction'], { ...offline, ...KEY });
  assert.match(direction.stdout, /^PRESENTATION /m, show('concept-seed --scope direction', direction));
  assert.ok(!direction.stdout.includes('IMAGE_GEN_AVAILABLE'), show('concept-seed --scope direction', direction));
  const keyless = await imp('concept-seed --scope surface (no key)', ['concept-seed', '--scope', 'surface'], offline);
  assert.match(keyless.stdout, /^PRESENTATION /m, show('concept-seed --scope surface (no key)', keyless));
  assert.ok(!keyless.stdout.includes('IMAGE_GEN_AVAILABLE'), show('concept-seed --scope surface (no key)', keyless));
}
