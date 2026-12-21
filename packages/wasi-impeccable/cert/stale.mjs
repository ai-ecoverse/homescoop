export default async function ({ run, write, read, assert }) {
  const H = '/home/impstale';
  const site = `${H}/site`;
  const bin = `${H}/bin`;
  const show = (label, r) => `${label} → rc=${r.status}\n--- stdout\n${r.stdout.slice(0, 1500)}\n--- stderr\n${r.stderr.slice(0, 1500)}`;
  const clean = (label, r) => assert.ok(!/Unknown command|panicked|wasm trap|unreachable|not supported by WASI/.test(r.stdout + r.stderr), show(label, r));
  await write(`${site.slice(1)}/PRODUCT.md`, '# App\n\n## Platform\nweb\n');
  await write(`${bin.slice(1)}/impeccable`, `#!/bin/sh\ntouch ${H}/probed\necho 'impeccable-engine 0.1.30'\n`);
  const ENV = { HOME: H, PATH: `/usr/bin:/bin:${bin}`, IMPECCABLE_NO_UPDATE_CHECK: '1', IMPECCABLE_NO_STALENESS_CHECK: '1', IMPECCABLE_NO_TELEMETRY: '1' };
  const imp = (args) => run(['impeccable', ...args], { cwd: site, env: ENV });

  const json = await imp(['doctor', '--json']);
  clean('doctor --json', json);
  assert.equal(json.status, 0, show('doctor --json', json));
  assert.equal(json.stderr, '', show('doctor --json', json));
  const report = JSON.parse(json.stdout);
  assert.equal(report.projectRoot, site, show('doctor --json', json));
  assert.ok(!('staleBinaries' in report), show('doctor --json', json));
  assert.deepEqual(report.findings.filter((f) => f.id === 'stale-path-binary'), [], show('doctor --json', json));

  const text = await imp(['doctor']);
  clean('doctor', text);
  assert.equal(text.status, 0, show('doctor', text));
  assert.equal(text.stderr, '', show('doctor', text));
  assert.match(text.stdout, /^Impeccable doctor: /, show('doctor', text));
  assert.doesNotMatch(text.stdout, /Older impeccable engine|stale-path-binary/, show('doctor', text));

  const help = await imp(['doctor', '--help']);
  clean('doctor --help', help);
  assert.equal(help.status, 0, show('doctor --help', help));
  assert.ok(help.stdout.startsWith('Usage: impeccable doctor [--json] [--fix] [--target <path>]\n'), show('doctor --help', help));

  assert.equal(await read(`${H}/probed`), null, 'no impeccable on PATH was started');
  const home = await run(['ls', '-A', H], { cwd: H });
  assert.equal(home.status, 0, show('ls', home));
  assert.deepEqual(home.stdout.split('\n').filter(Boolean).sort(), ['bin', 'site'], show('ls $HOME after doctor', home));
  const ls = await run(['ls', '-A', site], { cwd: H });
  assert.equal(ls.status, 0, show('ls site', ls));
  assert.deepEqual(ls.stdout.split('\n').filter(Boolean), ['PRODUCT.md'], show('ls site after doctor', ls));

  await write(`${H.slice(1)}/.impeccable/.keep`, '');
  for (const args of [['doctor', '--json'], ['doctor'], ['doctor']]) {
    const r = await imp(args);
    clean(args.join(' '), r);
    assert.equal(r.status, 0, show(args.join(' '), r));
    assert.equal(r.stderr, '', show(args.join(' '), r));
    assert.doesNotMatch(r.stdout, /Older impeccable engine|stale-path-binary|staleBinaries/, show(args.join(' '), r));
  }
  const loop = await imp(['loop', 'status', '--json']);
  clean('loop status --json', loop);
  assert.equal(loop.status, 1, show('loop status --json', loop));
  assert.deepEqual(JSON.parse(loop.stdout), { ok: false, error: 'Impeccable Loop is only available on macOS.' }, show('loop status --json', loop));
  assert.equal(await read(`${H}/probed`), null, 'no impeccable on PATH was started with ~/.impeccable present');
  assert.equal(await read(`${H}/.impeccable/stale-path-cache.json`), null, 'no stale-path-cache.json');
  const imphome = await run(['ls', '-A', `${H}/.impeccable`], { cwd: H });
  assert.equal(imphome.status, 0, show('ls ~/.impeccable', imphome));
  assert.deepEqual(imphome.stdout.split('\n').filter(Boolean), ['.keep'], show('ls ~/.impeccable after doctor and loop status', imphome));
  const again = await run(['ls', '-A', H], { cwd: H });
  assert.equal(again.status, 0, show('ls', again));
  assert.deepEqual(again.stdout.split('\n').filter(Boolean).sort(), ['.impeccable', 'bin', 'site'], show('ls $HOME after doctor and loop status', again));
}
