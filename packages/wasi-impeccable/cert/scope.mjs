export default async function ({ run, write, read, assert }) {
  const H = '/home/impscope';
  const site = `${H}/site`;
  const show = (label, r) => `${label} → rc=${r.status}\n--- stdout\n${r.stdout.slice(0, 2000)}\n--- stderr\n${r.stderr.slice(0, 1500)}`;
  const env = { HOME: H, IMPECCABLE_NO_UPDATE_CHECK: '1', IMPECCABLE_NO_TELEMETRY: '1' };
  const clean = (label, r) => assert.ok(!/Unknown command|panicked|wasm trap|unreachable|not supported by WASI/.test(r.stderr), show(label, r));
  const hook = async (label, event) => {
    const r = await run(['impeccable', 'hook'], { cwd: site, env, stdin: JSON.stringify(event) });
    clean(label, r);
    assert.equal(r.status, 0, show(label, r));
    assert.equal(r.stderr, '', show(label, r));
    return r.stdout;
  };
  const head = [
    '<!doctype html>',
    '<html><head><meta charset="utf-8"><title>Flowly</title>',
    '<style>',
    '  body { font-family: Inter, sans-serif; background: #000; color: #fff; margin: 48px; }',
    '  h1 { background: linear-gradient(135deg, #667eea, #764ba2); -webkit-background-clip: text; color: transparent; font-size: 72px; }',
    '  .card { border-radius: 24px; border-left: 4px solid #8b5cf6; box-shadow: 0 0 40px #8b5cf6; }',
    '  .card p { color: #666; }',
    '  button { background: linear-gradient(90deg, #8b5cf6, #ec4899); color: #fff; border: 0; padding: 12px 20px; }',
    '</style></head>',
    '<body>',
  ];
  const tail = ['<div class="card"><p>Everything your team needs, in one place.</p><button>Get started</button></div>', '</body></html>', ''];
  const OLD_H1 = '<h1>Supercharge your workflow</h1>';
  const NEW_H1 = '<h1>Ship faster with less noise</h1>';
  const SLOP = '<p style="color: #444; background: #333">Built for fast teams.</p>';
  const pageWith = (...body) => [...head, ...body, ...tail].join('\n');
  const edit = (session, file, before, after, oldString, newString) => ({
    session_id: session,
    cwd: site,
    hook_event_name: 'PostToolUse',
    tool_name: 'Edit',
    tool_input: { file_path: `${site}/${file}` },
    tool_response: { filePath: `${site}/${file}`, originalFile: before, oldString, newString, replaceAll: false, userModified: false },
  });
  await write(`${site.slice(1)}/package.json`, '{"name":"site","private":true}\n');

  const before = pageWith(OLD_H1);
  const headline = pageWith(NEW_H1);
  await write(`${site.slice(1)}/hero.html`, headline);
  const detect = await run(['impeccable', 'detect', '--json', 'hero.html'], { cwd: site, env });
  clean('detect --json hero.html', detect);
  assert.equal(detect.status, 2, show('detect --json hero.html', detect));
  const found = JSON.parse(detect.stdout).map((f) => f.antipattern).sort();
  assert.deepEqual([...new Set(found)], ['ai-color-palette', 'dark-glow', 'gradient-text', 'low-contrast', 'overused-font', 'side-tab'], show('detect --json hero.html', detect));
  assert.equal(await hook('a headline edit on a page full of findings', edit('s1', 'hero.html', before, headline, OLD_H1, NEW_H1)), '', 'the findings were there before the edit, so the hook reports none');

  const slop = pageWith(NEW_H1, SLOP);
  await write(`${site.slice(1)}/slop.html`, slop);
  const said = await hook('an edit that adds a low-contrast paragraph', edit('s2', 'slop.html', before, slop, OLD_H1, `${NEW_H1}\n${SLOP}`));
  const context = JSON.parse(said).hookSpecificOutput;
  assert.equal(context.hookEventName, 'PostToolUse', said);
  assert.match(context.additionalContext, /^\[impeccable@1\] Design hook findings requiring review in slop\.html \(1 issue\(s\)\):\n- L12 \[low-contrast\] Low contrast text\./, said);
  assert.equal((context.additionalContext.match(/^- L\d+ \[/gm) ?? []).length, 1, said);
  assert.equal(await read(`${site}/hero.html`), headline);
}
