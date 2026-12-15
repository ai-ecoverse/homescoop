export default async function ({ run, write, read, assert }) {
  const H = '/home/impfix';
  const site = `${H}/site`;
  const page = `${site}/page.html`;
  const show = (label, r) => `${label} → rc=${r.status}\n--- stdout\n${r.stdout.slice(0, 1500)}\n--- stderr\n${r.stderr.slice(0, 1500)}`;
  const imp = (args) => run(['impeccable', ...args], { cwd: site, env: { HOME: H, IMPECCABLE_NO_UPDATE_CHECK: '1', IMPECCABLE_NO_TELEMETRY: '1' } });
  const clean = (label, r) => assert.ok(!/Unknown command|Unknown option|panicked|wasm trap|unreachable|not supported by WASI/.test(r.stderr), show(label, r));
  const ls = async (dir) => {
    const r = await run(['ls', '-A', dir], { cwd: H });
    assert.equal(r.status, 0, show(`ls ${dir}`, r));
    return r.stdout.split('\n').filter(Boolean).sort();
  };
  const GRADIENT = 'h1 { background: linear-gradient(90deg, #7c3aed, #ec4899); -webkit-background-clip: text; background-clip: text; color: transparent; }';
  const SOLID = 'h1 { color: #7c3aed; }';
  const html = (rule) => `<!doctype html>\n<html><head><style>\n${rule}\n</style></head>\n<body><h1>Ship faster</h1><p>Body text.</p></body></html>\n`;
  const DIFF = `--- a/${page}\n+++ b/${page}\n@@ -1,5 +1,5 @@\n <!doctype html>\n <html><head><style>\n-${GRADIENT}\n+${SOLID}\n </style></head>\n <body><h1>Ship faster</h1><p>Body text.</p></body></html>\n`;
  const EDITS = [
    ['remove-css-decl', 'remove text gradient `background` on h1'],
    ['remove-css-decl', 'remove `-webkit-background-clip: text` on h1'],
    ['remove-css-decl', 'remove `background-clip: text` on h1'],
    ['set-readable-fallback-color', 'replace `color: transparent` with contrast-checked `color: #7c3aed` on h1'],
  ];
  const changed = `CHANGED:\n${EDITS.map(([action, detail]) => `  [gradient-text] ${page}:3 (${action}) ${detail}\n`).join('')}`;
  const DRY = 'SUMMARY (dry-run (pass --write to apply)): ';
  await write(`${site.slice(1)}/package.json`, '{"name":"site","private":true}\n');
  await write(`${page.slice(1)}`, html(GRADIENT));

  const before = await imp(['detect', 'page.html']);
  clean('detect page.html', before);
  assert.equal(before.status, 2, show('detect page.html', before));
  assert.match(before.stderr, /\[gradient-text\] background-clip: text \+ gradient/, show('detect page.html', before));

  const dry = await imp(['detect', '--fix', 'page.html']);
  clean('detect --fix page.html', dry);
  assert.equal(dry.status, 0, show('detect --fix page.html', dry));
  assert.equal(dry.stdout, DIFF, show('detect --fix page.html', dry));
  assert.equal(dry.stderr, `${changed}${DRY}1 file(s) scanned, 1 changed, 4 edit(s), 0 skipped\n`, show('detect --fix page.html', dry));
  assert.equal(await read(page), html(GRADIENT), 'a dry run leaves the page as it was');

  const json = await imp(['detect', '--fix', '--json', 'page.html']);
  clean('detect --fix --json page.html', json);
  assert.equal(json.status, 0, show('detect --fix --json page.html', json));
  assert.equal(json.stderr, '', show('detect --fix --json page.html', json));
  const out = JSON.parse(json.stdout);
  assert.equal(out.dryRun, true, show('detect --fix --json page.html', json));
  assert.equal(out.files.length, 1, show('detect --fix --json page.html', json));
  assert.equal(out.files[0].path, page, show('detect --fix --json page.html', json));
  assert.equal(out.files[0].changed, true, show('detect --fix --json page.html', json));
  assert.deepEqual(out.files[0].edits.map((e) => [e.rule, e.line, e.action, e.detail]), EDITS.map(([action, detail]) => ['gradient-text', 3, action, detail]), show('detect --fix --json page.html', json));
  assert.deepEqual(out.files[0].skipped, [], show('detect --fix --json page.html', json));
  assert.equal(out.files[0].diff, DIFF, show('detect --fix --json page.html', json));
  assert.deepEqual(out.summary, { filesScanned: 1, filesChanged: 1, totalEdits: 4, totalSkipped: 0, editsByRule: { 'gradient-text': 4 }, skippedByRule: {} }, show('detect --fix --json page.html', json));
  assert.equal(await read(page), html(GRADIENT), '--json without --write leaves the page as it was');

  const applied = await imp(['detect', '--fix', '--write', 'page.html']);
  clean('detect --fix --write page.html', applied);
  assert.equal(applied.status, 0, show('detect --fix --write page.html', applied));
  assert.equal(applied.stdout, DIFF, show('detect --fix --write page.html', applied));
  assert.equal(applied.stderr, `${changed}SUMMARY (applied): 1 file(s) scanned, 1 changed, 4 edit(s), 0 skipped\n`, show('detect --fix --write page.html', applied));
  assert.equal(await read(page), html(SOLID), '--write rewrites the page in place');

  const again = await imp(['detect', '--fix', 'page.html']);
  clean('detect --fix page.html (fixed)', again);
  assert.equal(again.status, 0, show('detect --fix page.html (fixed)', again));
  assert.equal(again.stdout, '', show('detect --fix page.html (fixed)', again));
  assert.equal(again.stderr, `${DRY}1 file(s) scanned, 0 changed, 0 edit(s), 0 skipped\n`, show('detect --fix page.html (fixed)', again));

  const after = await imp(['detect', '--json', 'page.html']);
  clean('detect --json page.html (fixed)', after);
  assert.deepEqual(JSON.parse(after.stdout).filter((f) => f.antipattern === 'gradient-text'), [], show('detect --json page.html (fixed)', after));

  const refusals = [
    [['detect', '--write', 'page.html'], 'Error: --write requires --fix\n'],
    [['detect', '--rule', 'gradient-text', 'page.html'], 'Error: --rule requires --fix\n'],
    [['detect', '--rule=gradient-text', 'page.html'], 'Error: --rule requires --fix\n'],
    [['detect', '--fix', 'https://example.com/'], 'Error: --fix only works on local files and directories (got "https://example.com/")\n'],
    [['detect', '--fix', '--changed'], 'Error: --changed reads the changed files from git, and this directory is not inside a git work tree. Pass the files or directories to scan instead.\n'],
    [['measure', 'align', 'page.html'], 'impeccable measure: needs browser capture; not available in this build yet\n'],
    [['measure'], 'impeccable measure: needs browser capture; not available in this build yet\n'],
    [['harnesses', '--catalog'], 'impeccable harnesses: needs the Impeccable MCP server; not available in this build yet\n'],
    [['agent-lines'], 'impeccable agent-lines: needs Impeccable account sign-in; not available in this build yet\n'],
    [['agent-lines', '--json'], 'impeccable agent-lines: needs Impeccable account sign-in; not available in this build yet\n'],
  ];
  for (const [args, stderr] of refusals) {
    const label = args.join(' ');
    const r = await imp(args);
    clean(label, r);
    assert.equal(r.status, 1, show(label, r));
    assert.equal(r.stdout, '', show(label, r));
    assert.equal(r.stderr, stderr, show(label, r));
  }
  assert.equal(await read(page), html(SOLID), 'no refusal touches the page');

  const help = await imp(['--help']);
  clean('--help', help);
  assert.equal(help.status, 0, show('--help', help));
  for (const verb of ['detect', 'install', 'context', 'whoami', 'status', 'foundations']) {
    assert.match(help.stdout, new RegExp(`^ {2}${verb} `, 'm'), show(`--help lists ${verb}`, help));
  }
  for (const verb of ['login', 'taste', 'walkthrough', 'loop', 'world', 'health', 'journeys', 'pro']) {
    assert.doesNotMatch(help.stdout, new RegExp(`^ {2}${verb} `, 'm'), show(`--help leaves out ${verb}`, help));
  }

  const foundationsHelp = await imp(['foundations', '--help']);
  clean('foundations --help', foundationsHelp);
  assert.equal(foundationsHelp.status, 0, show('foundations --help', foundationsHelp));
  assert.ok(foundationsHelp.stdout.startsWith('Usage: impeccable foundations [path] [--json] [--recheck]\n'), show('foundations --help', foundationsHelp));
  const plain = await imp(['foundations', '--json']);
  const recheck = await imp(['foundations', '--recheck', '--json']);
  clean('foundations --recheck --json', recheck);
  assert.equal(plain.status, 0, show('foundations --json', plain));
  assert.equal(recheck.status, 0, show('foundations --recheck --json', recheck));
  assert.deepEqual(JSON.parse(recheck.stdout), JSON.parse(plain.stdout), show('foundations --recheck --json', recheck));

  assert.deepEqual(await ls(H), ['site']);
  assert.deepEqual(await ls(site), ['package.json', 'page.html']);
}
