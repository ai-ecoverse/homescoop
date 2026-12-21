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
}
