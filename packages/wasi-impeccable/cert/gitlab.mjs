import { createHash } from 'node:crypto';

const PAGE = '<!doctype html>\n<html><head><title>t</title><style>\n.a { background: linear-gradient(90deg, #f0f, #0ff); -webkit-background-clip: text; background-clip: text; color: transparent; }\n</style></head>\n<body>\n<h1 class="a">Hello</h1>\n<h2 class="a">Hello</h2>\n</body></html>\n';

export default async function ({ run, write, assert }) {
  const H = '/home/impgitlab';
  await write(`${H.slice(1)}/site/pages/index.html`, PAGE);
  await write(`${H.slice(1)}/site/clean/index.html`, '<!doctype html>\n<html lang="en"><head><title>t</title></head><body><p>Hello</p></body></html>\n');
  const show = (label, r) => `${label} → rc=${r.status}\n--- stdout\n${r.stdout.slice(0, 3000)}\n--- stderr\n${r.stderr.slice(0, 800)}`;
  const detect = (args, cwd = 'site', env = {}) => run(['impeccable', 'detect', ...args], { cwd: `${H}/${cwd}`, stdin: '', env: { HOME: H, ...env } });

  const json = await detect(['--json', 'pages']);
  const found = JSON.parse(json.stdout);
  assert.ok(found.length >= 1, show('--json', json));
  const report = async (label, args, cwd, env) => {
    const r = await detect(args, cwd, env);
    assert.equal(r.status, 2, show(label, r));
    assert.equal(r.stderr, '', show(label, r));
    return JSON.parse(r.stdout);
  };
  const issues = await report('--gitlab pages', ['--gitlab', 'pages']);
  assert.deepEqual(issues.map((i) => i.check_name).sort(), found.map((f) => f.antipattern).sort(), 'the findings of --json');
  assert.equal(new Set(issues.map((i) => i.fingerprint)).size, issues.length, 'each finding has its own fingerprint');
  for (const issue of issues) {
    assert.deepEqual(Object.keys(issue).sort(), ['check_name', 'description', 'fingerprint', 'location', 'severity'], JSON.stringify(issue));
    assert.equal(issue.location.path, 'pages/index.html');
    assert.ok(issue.location.lines.begin >= 1 && ['info', 'minor', 'major'].includes(issue.severity), JSON.stringify(issue));
  }
  const part = (s) => { const n = Buffer.alloc(8); n.writeBigUInt64BE(BigInt(Buffer.byteLength(s))); return Buffer.concat([n, Buffer.from(s)]); };
  const first = found[0];
  const digest = createHash('sha256').update(Buffer.concat([first.antipattern, 'pages/index.html', first.snippet.split(/\s+/).filter(Boolean).join(' ')].map(part))).digest('hex').slice(0, 32);
  assert.ok(issues.some((i) => i.fingerprint === digest), `the fingerprint is the sha256 of rule, path and snippet: ${digest}\n${JSON.stringify(issues)}`);
  const inside = await report('--gitlab with CI_PROJECT_DIR', ['--gitlab', '.'], 'site/pages', { CI_PROJECT_DIR: `${H}/site` });
  assert.deepEqual(inside.map((i) => i.fingerprint).sort(), issues.map((i) => i.fingerprint).sort(), 'CI_PROJECT_DIR: the same paths from any directory');

  const clean = await detect(['--gitlab', 'clean']);
  assert.equal(clean.status, 0, show('--gitlab clean', clean));
  assert.equal(clean.stdout, '[]\n', show('--gitlab clean', clean));
  const missing = await detect(['--gitlab', 'clean', 'nope.html']);
  assert.notEqual(missing.status, 0, show('--gitlab with a missing file', missing));
  assert.equal(missing.stdout, '', show('a scan that did not finish writes no report', missing));
  for (const other of ['--json', '--github', '--sarif']) {
    const r = await detect(['--gitlab', other, 'pages']);
    assert.equal(r.status, 1, show(`--gitlab ${other}`, r));
    assert.equal(r.stderr, `Error: --gitlab cannot be used with ${other}\n`, show(`--gitlab ${other}`, r));
  }
  console.log(`gitlab: detect --gitlab reports the ${issues.length} findings of --json, with stable fingerprints and paths from CI_PROJECT_DIR; [] for a clean scan, nothing for one that did not finish`);
}
