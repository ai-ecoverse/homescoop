export default async function ({ run, write, read, assert }) {
  const H = '/home/impcodex';
  const REFUSED = "impeccable hooks install-codex: Codex's hooks run the native engine binary, which this WASI build for SLICC doesn't have; not available in this build yet\n";
  const own = `${JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo mine', timeout: 5 }] }] } }, null, 2)}\n`;
  const config = 'model = "gpt-5"\n';
  await write(`${H.slice(1)}/.codex/config.toml`, config);
  await write(`${H.slice(1)}/.codex/hooks.json`, own);
  await write(`${H.slice(1)}/codexhome/.keep`, '');
  const show = (label, r) => `${label} → rc=${r.status}\n--- stdout\n${r.stdout.slice(0, 800)}\n--- stderr\n${r.stderr.slice(0, 800)}`;
  const imp = (args, env = {}) => run(['impeccable', ...args], { cwd: H, env: { HOME: H, ...env } });
  const ls = async (dir) => {
    const r = await run(['ls', '-A', dir], { cwd: H });
    assert.equal(r.status, 0, show(`ls ${dir}`, r));
    return r.stdout.split('\n').filter(Boolean).sort();
  };
  const untouched = async (label) => {
    assert.deepEqual(await ls(H), ['.codex', 'codexhome'], label);
    assert.deepEqual(await ls(`${H}/.codex`), ['config.toml', 'hooks.json'], label);
    assert.deepEqual(await ls(`${H}/codexhome`), ['.keep'], label);
    assert.equal(await read(`${H}/.codex/hooks.json`), own, label);
    assert.equal(await read(`${H}/.codex/config.toml`), config, label);
  };

  const elsewhere = { CODEX_HOME: `${H}/codexhome`, IMPECCABLE_HOME: `${H}/imphome` };
  const cases = [
    ['hooks install-codex', ['hooks', 'install-codex'], {}],
    ['hooks install-codex --help', ['hooks', 'install-codex', '--help'], {}],
    ['hooks install-codex -h', ['hooks', 'install-codex', '-h'], {}],
    ['hooks Install-Codex', ['hooks', 'Install-Codex'], {}],
    ['hook-admin install-codex', ['hook-admin', 'install-codex'], {}],
    ['hooks install-codex (CODEX_HOME, IMPECCABLE_HOME)', ['hooks', 'install-codex'], elsewhere],
  ];
  for (const [label, args, env] of cases) {
    const r = await imp(args, env);
    assert.equal(r.stderr, REFUSED, show(label, r));
    assert.equal(r.status, 1, show(label, r));
    assert.equal(r.stdout, '', show(label, r));
  }
  await untouched('nothing written by hooks install-codex');

  const status = await imp(['hooks', 'status']);
  assert.equal(status.status, 0, show('hooks status', status));
  assert.match(status.stdout, /^Impeccable design hook$/m, show('hooks status', status));
  assert.equal(status.stderr, '', show('hooks status', status));

  const uninstall = await imp(['hooks', 'uninstall-codex']);
  assert.equal(uninstall.status, 0, show('hooks uninstall-codex', uninstall));
  assert.equal(uninstall.stdout, `No Impeccable design hooks found in ${H}/.codex/hooks.json.\n`, show('hooks uninstall-codex', uninstall));
  assert.equal(uninstall.stderr, '', show('hooks uninstall-codex', uninstall));

  const unknown = await imp(['hooks', 'nope']);
  assert.equal(unknown.status, 1, show('hooks nope', unknown));
  assert.equal(unknown.stderr, 'Unknown action: nope\nValid: status, on, off, ignore-rule, ignore-file, ignore-value, reset\n', show('hooks nope', unknown));
  await untouched('nothing written by hooks status, uninstall-codex or an unknown action');

  const decline = await imp(['hooks', 'decline-codex-offer']);
  assert.equal(decline.status, 0, show('hooks decline-codex-offer', decline));
  assert.equal(decline.stdout, 'Got it — Impeccable will not ask to install Codex design hooks again.\n', show('hooks decline-codex-offer', decline));
  assert.deepEqual(JSON.parse(await read(`${H}/.impeccable/codex-plugin-hooks.json`)), { offer: 'declined' });
  assert.deepEqual(await ls(`${H}/.impeccable`), ['codex-plugin-hooks.json']);

  for (const r of [status, uninstall, unknown, decline]) {
    assert.ok(!/panicked|wasm trap|unreachable|Could not resolve engine binary/.test(r.stderr), show('hooks', r));
  }
}
