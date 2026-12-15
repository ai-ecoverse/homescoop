export default async function ({ run, write, assert }) {
  const H = '/home/impscans';
  const site = `${H}/site`;
  const show = (label, r) => `${label} → rc=${r.status}\n--- stdout\n${r.stdout.slice(0, 2000)}\n--- stderr\n${r.stderr.slice(0, 1500)}`;
  const imp = (args) => run(['impeccable', ...args], { cwd: site, env: { HOME: H, IMPECCABLE_NO_UPDATE_CHECK: '1', IMPECCABLE_NO_TELEMETRY: '1' } });
  const clean = (label, r) => assert.ok(!/Unknown command|panicked|wasm trap|unreachable/.test(r.stderr), show(label, r));
  const COPY = 'This paragraph is reading copy that is comfortably longer than the fifty characters the check asks for before it measures leading.';
  const page = (title, css, body) => `<!DOCTYPE html><html><head><title>${title}</title><style>${css}</style></head><body>${body}</body></html>\n`;
  const BAND = '.b { background: #1e293b; color: #f8fafc; padding: 24px 0; }';
  const band = (title, inner) => page(title, `${BAND} .c { ${inner} }`, '<section class="b"><div class="c"><p>Copy inside the band</p></div></section>');
  const pages = {
    'leading-inherited.html': [page('Inherited', 'body { font-size: 16px; line-height: 1.6; } p { font-size: 20px; }', `<p>${COPY}</p>`), []],
    'leading-var.html': [page('Var', ':root { --leading: 1.6; } body { font-size: 16px; line-height: var(--leading); } p { font-size: 20px; }', `<p>${COPY}</p>`), []],
    'leading-length.html': [page('Length', 'body { font-size: 16px; line-height: 25.6px; } p { font-size: 20px; }', `<p>${COPY}</p>`), [['tight-leading', 'line-height 1.28x (need >=1.3)']]],
    'leading-tight.html': [page('Tight', 'body { font-size: 16px; line-height: 1.16; } p { font-size: 18px; }', `<p>${COPY}</p>`), [['tight-leading', 'line-height 1.16x (need >=1.3)']]],
    'inset-calc.html': [band('Calc', 'width: calc(100% - 32px); margin-inline: auto;'), []],
    'inset-min.html': [band('Min', 'width: min(1160px, 100% - 32px); margin-inline: auto;'), []],
    'margin-inline.html': [band('Margin', 'margin-inline: 24px;'), []],
    'margin-one.html': [band('One side', 'margin-inline: 24px 0;'), [['cramped-padding', '<section> "b": children flush against bg on right (no inset)']]],
    'inset-unspaced.html': [band('Unspaced', 'width: calc(100%-32px); margin-inline: auto;'), [['cramped-padding', '<section> "b": children flush against bg on right/left (no inset)']]],
    'inset-min-width.html': [band('Min width', 'width: calc(100% - 32px); min-width: 100%; margin-inline: auto;'), [['cramped-padding', '<section> "b": children flush against bg on right/left (no inset)']]],
    'rem-root-down.html': [page('Root down', 'html { font-size: 62.5%; } p { font-size: 1.1rem; }', `<main><p>${COPY}</p></main>`), [['tiny-text', '11px body text']]],
    'rem-root-even.html': [page('Root even', 'html { font-size: 62.5%; } p { font-size: 1.6rem; }', `<main><p>${COPY}</p></main>`), []],
    'rem-root-up.html': [page('Root up', 'html { font-size: 125%; } p { font-size: 0.7rem; }', `<main><p>${COPY}</p></main>`), []],
  };
  await write(`${site.slice(1)}/clean.css`, '.a { color: inherit; }\n');
  await write(`${site.slice(1)}/stripe.css`, '.card { border-left: 4px solid #ff0000; border-radius: 12px; }\n');
  for (const [name, [html]] of Object.entries(pages)) await write(`${site.slice(1)}/${name}`, html);

  const ran = await imp(['detect', '--json', 'clean.css']);
  clean('detect --json clean.css', ran);
  assert.equal(ran.status, 0, show('detect --json clean.css', ran));
  assert.equal(ran.stdout, '[]\n', show('detect --json clean.css', ran));

  for (const [targets, warning] of [
    [['missing.css'], /^Warning: cannot access missing\.css$/m],
    [['clean.css', 'missing.css'], /^Warning: cannot access missing\.css$/m],
    [['https://example.com/'], /^Error: URL scans need a browser; not available in this build yet$/m],
    [['--cdp', '9222'], /^Error: --cdp scans need a browser; not available in this build yet$/m],
  ]) {
    const label = `detect --json ${targets.join(' ')}`;
    const r = await imp(['detect', '--json', ...targets]);
    clean(label, r);
    assert.equal(r.status, 1, show(label, r));
    assert.equal(r.stdout, '', show(label, r));
    assert.match(r.stderr, warning, show(label, r));
  }

  const partial = await imp(['detect', '--json', 'stripe.css', 'missing.css']);
  clean('detect --json stripe.css missing.css', partial);
  assert.equal(partial.status, 1, show('detect --json stripe.css missing.css', partial));
  assert.match(partial.stderr, /^Warning: cannot access missing\.css$/m, show('detect --json stripe.css missing.css', partial));
  const kept = JSON.parse(partial.stdout);
  assert.deepEqual(kept.map((f) => f.antipattern), ['side-tab'], show('detect --json stripe.css missing.css', partial));
  assert.match(kept[0].file, /stripe\.css$/, show('detect --json stripe.css missing.css', partial));

  for (const [name, [, want]] of Object.entries(pages)) {
    const label = `detect --json ${name}`;
    const r = await imp(['detect', '--json', name]);
    clean(label, r);
    assert.equal(r.status, want.length ? 2 : 0, show(label, r));
    assert.equal(r.stderr, '', show(label, r));
    assert.deepEqual(JSON.parse(r.stdout).map((f) => [f.antipattern, f.snippet]), want, show(label, r));
  }
}
