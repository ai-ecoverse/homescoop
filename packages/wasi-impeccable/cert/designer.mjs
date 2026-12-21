export default async function ({ run, write, assert }) {
  const H = '/home/impdesigner';
  const site = `${H}/site`;
  const show = (label, r) => `${label} → rc=${r.status}\n--- stdout\n${r.stdout.slice(0, 1500)}\n--- stderr\n${r.stderr.slice(0, 1500)}`;
  const ENV = { HOME: H, IMPECCABLE_NO_UPDATE_CHECK: '1', IMPECCABLE_NO_TELEMETRY: '1' };
  const imp = (args, opts = {}) => run(['impeccable', ...args], { cwd: site, env: ENV, ...opts });
  const clean = (label, r) => assert.ok(!/Unknown command|panicked|wasm trap|unreachable|not supported by WASI/.test(r.stderr), show(label, r));
  const USAGE = 'Usage: impeccable designer [--wait | next | answer <drawId> <file> | applied <txId> | stop]\n';
  const MAC = 'impeccable designer works with Impeccable Loop, which runs on macOS.\n';
  const PORT = "refused: not-your-server: designer's port check needs macOS or Linux\n";
  const OFF_MAC = 'Impeccable Loop is only available on macOS.';
  const version = (n, root = '.v-root') => ({ html: `<section class="hero">${n}</section>`, css: `${root} { padding: ${n}rem; }` });
  const UNROOTED = "Version 2's css has a rule Loop won't show: `.hero` doesn't start with .v-root. Start every selector with .v-root, the version's root element: `.v-root` for the root itself, `.v-root .card` inside it.\n";
  await write(`${site.slice(1)}/package.json`, '{"name":"site","private":true}\n');
  await write(`${site.slice(1)}/three.json`, `${JSON.stringify([version(1), version(2), version(3)])}\n`);
  await write(`${site.slice(1)}/two.json`, `${JSON.stringify([version(1), version(2)])}\n`);
  await write(`${site.slice(1)}/hero.json`, `${JSON.stringify([version(1), version(2, '.v-root .card, .hero'), version(3)])}\n`);

  const help = await imp(['designer', '--help']);
  clean('designer --help', help);
  assert.equal(help.status, 0, show('designer --help', help));
  assert.equal(help.stderr, '', show('designer --help', help));
  assert.ok(help.stdout.startsWith(USAGE), show('designer --help', help));
  assert.match(help.stdout, /^ {2}impeccable designer answer <drawId> <file>$/m, show('designer --help', help));
  assert.match(help.stdout, /^ {2}impeccable designer applied <txId>\n {35}say the source has the kept version, or the removal$/m, show('designer --help', help));
  assert.match(help.stdout, /^ {2}impeccable designer --wait {7}start if needed, then wait for the next request with no time limit;\n {35}for a background task beside the dev server$/m, show('designer --help', help));

  for (const args of [['designer'], ['designer', '--wait'], ['designer', 'next'], ['designer', 'serve'], ['designer', 'stop'], ['designer', 'applied', 'tx1'], ['designer', 'answer', 'd1', 'three.json']]) {
    const label = args.join(' ');
    const r = await imp(args);
    clean(label, r);
    assert.equal(r.status, 1, show(label, r));
    assert.equal(r.stdout, '', show(label, r));
    assert.equal(r.stderr, MAC, show(label, r));
  }

  const two = await imp(['designer', 'answer', 'd1', 'two.json']);
  clean('designer answer two.json', two);
  assert.equal(two.status, 1, show('designer answer two.json', two));
  assert.equal(two.stderr, 'two.json needs exactly three versions, as a JSON array of {"html", "css"}; it has 2.\n', show('designer answer two.json', two));
  const unrooted = await imp(['designer', 'answer', 'd1', 'hero.json']);
  clean('designer answer hero.json', unrooted);
  assert.equal(unrooted.status, 1, show('designer answer hero.json', unrooted));
  assert.equal(unrooted.stdout, '', show('designer answer hero.json', unrooted));
  assert.equal(unrooted.stderr, UNROOTED, show('designer answer hero.json', unrooted));
  const missing = await imp(['designer', 'answer', 'd1', 'nope.json']);
  clean('designer answer nope.json', missing);
  assert.equal(missing.status, 1, show('designer answer nope.json', missing));
  assert.match(missing.stderr, /^Couldn't read nope\.json: /, show('designer answer nope.json', missing));

  for (const origin of ['http://localhost:5173/', 'http://127.0.0.1:5173/', 'https://example.com/']) {
    const label = `designer check-origin ${origin}`;
    const r = await imp(['designer', 'check-origin', origin]);
    clean(label, r);
    assert.equal(r.status, 1, show(label, r));
    assert.equal(r.stdout, PORT, show(label, r));
    assert.equal(r.stderr, '', show(label, r));
  }

  for (const args of [['designer', 'answer', 'd1'], ['designer', 'check-origin'], ['designer', 'bogus'], ['designer', '--wait', 'now']]) {
    const label = args.join(' ');
    const r = await imp(args);
    clean(label, r);
    assert.equal(r.status, 1, show(label, r));
    assert.equal(r.stdout, '', show(label, r));
    assert.ok(r.stderr.startsWith(USAGE), show(label, r));
  }

  for (const args of [['loop', 'status'], ['loop', 'connect'], ['loop', 'connect', '--agent', 'claude'], ['loop', 'install', '--no-open'], ['loop', 'update']]) {
    const label = args.join(' ');
    const r = await imp(args);
    clean(label, r);
    assert.equal(r.status, 1, show(label, r));
    assert.equal(r.stdout, '', show(label, r));
    assert.equal(r.stderr, `${OFF_MAC}\n`, show(label, r));
  }
  for (const args of [['loop', 'status', '--json'], ['loop', 'connect', '--json']]) {
    const label = args.join(' ');
    const r = await imp(args);
    clean(label, r);
    assert.equal(r.status, 1, show(label, r));
    assert.deepEqual(JSON.parse(r.stdout), { ok: false, error: OFF_MAC }, show(label, r));
  }
  for (const args of [['loop', 'disconnect'], ['loop', 'disconnect', '--agent', 'claude'], ['loop', 'disconnect', '--remove-mcp'], ['loop', 'disconnect', '--agent', 'codex', '--remove-mcp'], ['loop', 'disconnect', '--agent', 'nope']]) {
    const label = args.join(' ');
    const r = await imp(args);
    clean(label, r);
    assert.equal(r.status, 1, show(label, r));
    assert.equal(r.stdout, '', show(label, r));
    assert.equal(r.stderr, `${OFF_MAC}\n`, show(label, r));
  }
  for (const args of [['loop', 'disconnect', '--json'], ['loop', 'disconnect', '--agent', 'opencode', '--remove-mcp', '--json']]) {
    const label = args.join(' ');
    const r = await imp(args);
    clean(label, r);
    assert.equal(r.status, 1, show(label, r));
    assert.equal(r.stderr, '', show(label, r));
    assert.deepEqual(JSON.parse(r.stdout), { ok: false, error: OFF_MAC, agents: [] }, show(label, r));
  }
  const DISCONNECT = '       impeccable loop disconnect [--agent claude|codex|cursor|copilot|opencode|antigravity] [--remove-mcp] [--json]\n';
  for (const [args, why] of [
    [['loop', 'disconnect', '--agent'], '--agent needs a harness name.'],
    [['loop', 'disconnect', '--agent', 'claude', '--agent', 'codex'], '--agent may only be passed once to loop disconnect.'],
    [['loop', 'disconnect', '--bogus'], 'Unknown argument for loop disconnect: --bogus'],
  ]) {
    const label = args.join(' ');
    const r = await imp(args);
    clean(label, r);
    assert.equal(r.status, 1, show(label, r));
    assert.equal(r.stdout, '', show(label, r));
    assert.ok(r.stderr.startsWith(`${why}\nUsage: impeccable loop install `), show(label, r));
    assert.ok(r.stderr.endsWith(`\n${DISCONNECT}`), show(label, r));
  }
  const bogus = await imp(['loop', 'disconnect', '--bogus', '--json']);
  clean('loop disconnect --bogus --json', bogus);
  assert.equal(bogus.status, 1, show('loop disconnect --bogus --json', bogus));
  assert.equal(bogus.stderr, '', show('loop disconnect --bogus --json', bogus));
  const bogusJson = JSON.parse(bogus.stdout);
  assert.deepEqual([bogusJson.ok, bogusJson.agents], [false, []], show('loop disconnect --bogus --json', bogus));
  assert.ok(bogusJson.error.startsWith('Unknown argument for loop disconnect: --bogus\nUsage: impeccable loop install ') && bogusJson.error.endsWith(DISCONNECT.trimEnd()), show('loop disconnect --bogus --json', bogus));

  const UPGRADE = '       impeccable loop connect --upgrade|--check [--agent claude|codex|antigravity|cursor] [--json]\n';
  const usage = await imp(['loop']);
  clean('loop', usage);
  assert.equal(usage.status, 1, show('loop', usage));
  assert.ok(usage.stderr.includes(`[--json]\n${UPGRADE}       impeccable loop connect --mcp-only `), show('loop', usage));
  assert.ok(usage.stderr.endsWith(`\n${DISCONNECT}`), show('loop', usage));
  for (const args of [['loop', 'connect', '--upgrade'], ['loop', 'connect', '--check'], ['loop', 'connect', '--check', '--agent', 'cursor'], ['loop', 'connect', '--upgrade', '--agent', 'claude']]) {
    const label = args.join(' ');
    const r = await imp(args);
    clean(label, r);
    assert.equal(r.status, 1, show(label, r));
    assert.equal(r.stdout, '', show(label, r));
    assert.equal(r.stderr, `${OFF_MAC}\n`, show(label, r));
  }
  for (const [args, env, cliVersion] of [
    [['loop', 'connect', '--upgrade', '--json'], ENV, null],
    [['loop', 'connect', '--check', '--json'], { ...ENV, IMPECCABLE_CLI_VERSION: '4.13.7' }, '4.13.7'],
  ]) {
    const label = args.join(' ');
    const r = await imp(args, { env });
    clean(label, r);
    assert.equal(r.status, 1, show(label, r));
    assert.equal(r.stderr, '', show(label, r));
    assert.deepEqual(JSON.parse(r.stdout), { ok: false, cliVersion, error: OFF_MAC }, show(label, r));
  }
  const extra = await imp(['loop', 'connect', '--check', 'now']);
  clean('loop connect --check now', extra);
  assert.equal(extra.status, 1, show('loop connect --check now', extra));
  assert.equal(extra.stdout, '', show('loop connect --check now', extra));
  assert.ok(extra.stderr.startsWith('--upgrade and --check go with loop connect [--agent claude|codex|antigravity|cursor] [--json], and nothing else.\nUsage: impeccable loop install '), show('loop connect --check now', extra));

  const REMINDER = 'A dev server was started. Run `npx impeccable designer --wait` in the background so Live edits in Impeccable Loop reach you; when it prints a request, do what its `do` field says, then run `npx impeccable designer --wait` in the background again.';
  const hookInput = (command) => `${JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command }, tool_response: { exit_code: 0 }, cwd: site })}\n`;
  for (const [command, env, stdout] of [
    ['npx vite --port 5173', ENV, ''],
    ['npm run build', ENV, ''],
    ['npx vite --port 5173', { ...ENV, IMPECCABLE_TEST_DESIGNER_HOOK: '1' }, `${JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: REMINDER } })}\n`],
    ['npx vite build', { ...ENV, IMPECCABLE_TEST_DESIGNER_HOOK: '1' }, ''],
  ]) {
    const label = `designer-hook (${command}${env === ENV ? '' : ', IMPECCABLE_TEST_DESIGNER_HOOK'})`;
    const r = await imp(['designer-hook'], { env, stdin: hookInput(command) });
    clean(label, r);
    assert.equal(r.status, 0, show(label, r));
    assert.equal(r.stderr, '', show(label, r));
    assert.equal(r.stdout, stdout, show(label, r));
  }

  const EXHAUSTED = 'No harness chosen and no more input to read. Run npx impeccable install -y, or name them with --providers=claude,codex.\nPass providers explicitly, e.g. --providers=claude,cursor\n';
  for (const [stdin, stderr] of [
    ['nope', EXHAUSTED],
    ['claude,nope', EXHAUSTED],
    [',', EXHAUSTED],
    ['nope\n', 'Unknown provider(s): nope. Pass --providers=<names> or -y.\n'],
    ['claude,nope\n', 'Unknown provider(s): nope. Pass --providers=<names> or -y.\n'],
    ['', 'no harness selected; pass --providers=<names> or -y\n'],
  ]) {
    const label = `install with stdin ${JSON.stringify(stdin)}`;
    const r = await imp(['install'], { stdin });
    clean(label, r);
    assert.equal(r.status, 1, show(label, r));
    assert.match(r.stdout, /Select harnesses \(comma-separated: [^)]*\): $/, show(label, r));
    assert.equal(r.stderr, stderr, show(label, r));
  }

  const home = await run(['ls', '-A', H], { cwd: H });
  assert.equal(home.status, 0, show('ls', home));
  assert.deepEqual(home.stdout.split('\n').filter(Boolean), ['site'], show('ls $HOME after designer, loop and install', home));
  const ls = await run(['ls', '-A', site], { cwd: H });
  assert.equal(ls.status, 0, show('ls site', ls));
  assert.deepEqual(ls.stdout.split('\n').filter(Boolean).sort(), ['hero.json', 'package.json', 'three.json', 'two.json'], show('ls site after designer, loop and install', ls));
}
