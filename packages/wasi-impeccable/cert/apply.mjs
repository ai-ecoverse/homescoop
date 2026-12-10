export default async function ({ run, write, read, assert }) {
  const H = '/home/impapply';
  const site = `${H}/site`;
  const show = (label, r) => `${label} → rc=${r.status}\n--- stdout\n${r.stdout.slice(0, 2000)}\n--- stderr\n${r.stderr.slice(0, 1500)}`;
  const imp = (args, env = {}) => run(['impeccable', ...args], { cwd: site, env: { HOME: H, IMPECCABLE_NO_UPDATE_CHECK: '1', IMPECCABLE_NO_TELEMETRY: '1', ...env } });
  const clean = (label, r) => assert.ok(!/Unknown command|panicked|wasm trap|unreachable|not supported by WASI/.test(r.stderr), show(label, r));
  const INDEX = '<!doctype html>\n<html><body><h1>Field Notes</h1></body></html>\n';
  const PENDING = `${JSON.stringify({ version: 1, entries: [{ id: 'e1', pageUrl: 'http://localhost:5173/', ops: [{ ref: 'r1', originalText: 'Field Notes', newText: 'Field Journal', sourceHint: { file: 'index.html', line: 2 } }] }] })}\n`;
  const NO_CHAT = 'Apply needs your chat agent: start live mode in your chat, then press Apply again.';
  const removed = (name) => `IMPECCABLE_LIVE_COPY_AGENT=${name} was removed: Apply no longer starts an agent CLI. Unset it and start live mode in your chat.`;
  await write(`${site.slice(1)}/package.json`, '{"name":"site","private":true}\n');
  await write(`${site.slice(1)}/index.html`, INDEX);
  await write(`${site.slice(1)}/.impeccable/live/pending-manual-edits.json`, PENDING);

  const help = await imp(['live-commit-manual-edits', '--help']);
  clean('live-commit-manual-edits --help', help);
  assert.equal(help.status, 0, show('live-commit-manual-edits --help', help));
  assert.equal(help.stdout, 'Usage: impeccable live-commit-manual-edits [--page-url=<url>] [--provider=auto|chat|mock]\n', show('live-commit-manual-edits --help', help));

  for (const [label, args, env, reason] of [
    ['auto', [], {}, NO_CHAT],
    ['IMPECCABLE_LIVE_COPY_AGENT=chat', [], { IMPECCABLE_LIVE_COPY_AGENT: 'chat' }, NO_CHAT],
    ['--provider=codex', ['--provider=codex'], {}, removed('codex')],
    ['--provider=claude', ['--provider=claude'], {}, removed('claude')],
    ['IMPECCABLE_LIVE_COPY_AGENT=codex', [], { IMPECCABLE_LIVE_COPY_AGENT: 'codex' }, removed('codex')],
    ['IMPECCABLE_LIVE_COPY_AGENT=claude', [], { IMPECCABLE_LIVE_COPY_AGENT: ' Claude ' }, removed('claude')],
  ]) {
    const name = `live-commit-manual-edits (${label})`;
    const r = await imp(['live-commit-manual-edits', ...args], env);
    clean(name, r);
    assert.equal(r.status, 0, show(name, r));
    assert.equal(r.stderr, '', show(name, r));
    const out = JSON.parse(r.stdout);
    assert.deepEqual(out.applied, [], show(name, r));
    assert.deepEqual(out.files, [], show(name, r));
    assert.deepEqual(out.failed.map((f) => [f.id, f.reason]), [['e1', reason]], show(name, r));
    assert.equal(out.count, 1, show(name, r));
    assert.equal(out.totalCount, 1, show(name, r));
    assert.equal(await read(`${site}/index.html`), INDEX, name);
  }
}
