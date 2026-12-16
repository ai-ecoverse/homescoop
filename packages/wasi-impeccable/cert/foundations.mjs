export default async function ({ run, write, assert }) {
  const H = '/home/impfound';
  const site = `${H}/site`;
  const dirty = `<!doctype html>
<html><head><style>
body { font-family: Inter, Arial, sans-serif; color: #000; background: #fff; }
.hero { background: linear-gradient(135deg, #667eea, #764ba2); }
</style></head><body>
<div class="hero"><h1>Hello</h1><p style="color:#999">gray on purple</p></div>
</body></html>
`;
  await write(`${site.slice(1)}/.git/HEAD`, 'ref: refs/heads/main\n');
  await write(`${site.slice(1)}/package.json`, '{"name":"site","private":true,"homepage":"https://shop.impeccable-cert.dev/","dependencies":{"left-pad":"^1.3.0"},"scripts":{"test":"node --test"}}\n');
  await write(`${site.slice(1)}/index.html`, dirty);
  const show = (label, r) => `${label} → rc=${r.status}\n--- stdout\n${r.stdout.slice(0, 1200)}\n--- stderr\n${r.stderr.slice(0, 600)}`;
  const imp = (args, cwd = site) => run(['impeccable', ...args], { cwd, env: { HOME: H, IMPECCABLE_NO_UPDATE_CHECK: '1', IMPECCABLE_NO_TELEMETRY: '1' } });
  const unknown = (verb) => `Unknown command: "${verb}"\n\nTo see a list of supported commands, run:\n  impeccable --help\n`;

  for (const [args, cwd] of [
    [['foundations'], site],
    [['foundations', '--json'], site],
    [['foundations', '--recheck', '--json'], site],
    [['foundations', 'site'], H],
    [['health'], site],
    [['health', 'on'], site],
    [['health', 'status'], site],
    [['health-design-refresh'], site],
  ]) {
    const label = args.join(' ');
    const r = await imp(args, cwd);
    assert.equal(r.status, 1, show(label, r));
    assert.equal(r.stdout, '', show(label, r));
    assert.equal(r.stderr, unknown(args[0]), show(label, r));
  }

  const scan = await imp(['detect', '--json', 'index.html']);
  assert.equal(scan.status, 2, show('detect --json index.html', scan));
  assert.ok(!/panicked|wasm trap|unreachable/.test(scan.stderr), show('detect --json index.html', scan));
  const ids = new Set(JSON.parse(scan.stdout).map((f) => f.antipattern));
  assert.ok(ids.has('low-contrast'), show('detect --json index.html', scan));

  const ls = await run(['ls', '-A', H], { cwd: H });
  assert.equal(ls.status, 0, show('ls', ls));
  assert.deepEqual(ls.stdout.split('\n').filter(Boolean), ['site'], show('ls after foundations, health and detect', ls));
}
