import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { certChanged, defaultSh, exactVersion, judge, main, parseExpect, parseNegatives, summaryTable } from '../cert-negatives.mjs';
import { job } from './ladder-workflow.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const NPM = '@ai-ecoverse/wasm-fixture';
const PY = '@ai-ecoverse/wasix-python';
const BASE = 'a'.repeat(40);

function meta(negatives, extra = {}) {
  return { harness: 'slicc-kernel', users: 'enforce', needs: [PY], needsInstall: [`${PY}@3.15.3-6`], negatives, ...extra };
}

const entry = (over = {}) => ({ version: '1.0.0-1', specs: ['a.mjs'], expect: 'rc=127', ...over });
const ctx = { pkg: 'fixture', specs: ['a.mjs', 'b.mjs'], version: '1.0.0-3' };

test('exact versions only: no ranges, tags, x-ranges, v prefixes, partial or padded versions', () => {
  for (const v of ['1.0.0-1', '4.0.7-6', '2.9.0-post0.3', '0.16.0-11', '1.2.3']) assert.equal(exactVersion(v), true, v);
  for (const v of ['latest', 'next', '^4.0.7-6', '~4.0.7-6', '4.0.x', '4.0', '4', '*', '>=4.0.7-6', '<4.0.8', '4.0.7-5 || 4.0.7-6', '4.0.7-5 - 4.0.7-6', 'v4.0.7-6', ' 4.0.7-6', '4.0.7-6 ', '01.0.0-1', '1.0.0-1+build', '', null, undefined, 4]) {
    assert.equal(exactVersion(v), false, String(v));
  }
});

test('parseNegatives: a valid list comes back normalized, with its expect text or regex', () => {
  const { entries, errors } = parseNegatives(
    meta([
      entry({ specs: ['a.mjs', 'b.mjs'] }),
      entry({ version: '1.0.0-2', expect: '/numpy-config: command not found|rc=127/i', kernel: '@ai-ecoverse/slicc-kernel@1.132.1', needsInstall: [`${PY}@3.14.2-27`], why: 'cp314' }),
    ]),
    ctx,
  );
  assert.deepEqual(errors, []);
  assert.deepEqual(entries, [
    { index: 0, version: '1.0.0-1', specs: ['a.mjs', 'b.mjs'], expect: { text: 'rc=127' }, kernel: null, needsInstall: [], why: null },
    { index: 1, version: '1.0.0-2', specs: ['a.mjs'], expect: { re: 'numpy-config: command not found|rc=127', flags: 'i' }, kernel: '@ai-ecoverse/slicc-kernel@1.132.1', needsInstall: [`${PY}@3.14.2-27`], why: 'cp314' },
  ]);
  assert.deepEqual(parseNegatives({ harness: 'slicc-kernel' }, ctx), { entries: [], errors: [] });
});

test('parseNegatives: every malformed list or entry fails, naming the entry and what is wrong', () => {
  const cases = [
    [{}, /negatives is not a non-empty list/],
    [[], /negatives is not a non-empty list/],
    [['1.0.0-1'], /negatives\[0\] is not an object/],
    [[entry({ spec: ['a.mjs'] })], /negatives\[0\] has unknown key\(s\) spec/],
    [[entry({ version: undefined })], /negatives\[0\] version undefined is not an exact version/],
    [[entry({ version: 'latest' })], /version "latest" is not an exact version \(no range, tag or v prefix\)/],
    [[entry({ version: '^1.0.0-1' })], /version "\^1\.0\.0-1" is not an exact version/],
    [[entry({ version: '1.0.x' })], /version "1\.0\.x" is not an exact version/],
    [[entry({ version: '1.0.0-3' })], /version 1\.0\.0-3 is not older than this pull request's 1\.0\.0-3/],
    [[entry({ version: '1.0.1-1' })], /version 1\.0\.1-1 is not older than this pull request's 1\.0\.0-3/],
    [[entry({ specs: [] })], /specs is not a non-empty list of spec file names in cert\/$/],
    [[entry({ specs: 'a.mjs' })], /specs is not a non-empty list/],
    [[entry({ specs: ['../a.mjs'] })], /specs is not a non-empty list/],
    [[entry({ specs: ['a.mjs', 'a.mjs'] })], /specs lists a\.mjs twice/],
    [[entry({ specs: ['c.mjs'] })], /specs c\.mjs not in cert\/$/],
    [[entry({ expect: undefined })], /expect is not a non-empty string/],
    [[entry({ expect: '  ' })], /expect is not a non-empty string/],
    [[entry({ expect: /x/ })], /expect is not a non-empty string/],
    [[entry({ expect: '/(unclosed/' })], /expect \/\(unclosed\/ is not a regular expression/],
    [[entry({ kernel: '@ai-ecoverse/slicc-kernel@latest' })], /kernel is not an exact @ai-ecoverse\/slicc-kernel@<version>/],
    [[entry({ kernel: '@ai-ecoverse/slicc-kernel@^1.132.1' })], /kernel is not an exact/],
    [[entry({ kernel: 'slicc-kernel-negative' })], /kernel is not an exact/],
    [[entry({ needsInstall: [] })], /needsInstall is not a non-empty list of npm specs/],
    [[entry({ needsInstall: [`${PY}@^3.14.2-27`] })], /needsInstall "@ai-ecoverse\/wasix-python@\^3\.14\.2-27" is not an exact @scope\/name@<version>/],
    [[entry({ needsInstall: [PY] })], /needsInstall "@ai-ecoverse\/wasix-python" is not an exact/],
    [[entry({ needsInstall: ['@ai-ecoverse/wasm-bash@5.3.0-20'] })], /needsInstall @ai-ecoverse\/wasm-bash is not in needs, so run\.mjs would not mount it/],
    [[entry({ needsInstall: [`${PY}@3.14.2-27`, `${PY}@3.14.2-26`] })], /needsInstall names @ai-ecoverse\/wasix-python twice/],
    [[entry({ why: '' })], /why is not a non-empty string/],
  ];
  for (const [negatives, want] of cases) {
    const { entries, errors } = parseNegatives(meta(negatives), ctx);
    assert.deepEqual(entries, [], JSON.stringify(negatives));
    assert.ok(errors.some((e) => want.test(e) && e.startsWith('packages/fixture/cert/meta.json: negatives')), `${JSON.stringify(negatives)}: ${errors.join(' / ')}`);
  }
  const host = parseNegatives(meta([entry()], { harness: 'host-node' }), ctx);
  assert.match(host.errors.join('\n'), /harness host-node runs no browser specs, so no negative can run/);
  const mixed = parseNegatives(meta([entry(), entry({ version: 'next' })]), ctx);
  assert.deepEqual(mixed.entries, [], 'one bad entry runs none');
});

const one = (expect = 'a: rc=127', specs = ['a.mjs']) => ({ version: '1.0.0-1', specs, expect: parseExpect(expect) });
const report = (specs, extra = {}) => ({ tarballs: [{ name: NPM, version: '1.0.0-1', sha256: 'f'.repeat(64) }], specs, error: null, ...extra });

test('judge: each listed spec must run and fail with its expect; prove-negative.mjs rule, plus the expected reason', () => {
  const failed = report([{ spec: 'a.mjs', status: 'fail', error: 'AssertionError: a: rc=127 stderr=a: command not found\n    at x', cases: { pass: [], fail: [] } }]);
  assert.deepEqual(judge(one(), { report: failed, status: 1, sha256: 'f'.repeat(64) }), {
    ok: true,
    rows: [{ spec: 'a.mjs', result: 'failed', detail: 'AssertionError: a: rc=127 stderr=a: command not found' }],
  });
  const viaCase = report([{ spec: 'a.mjs', status: 'fail', error: 'x', cases: { pass: [], fail: [{ id: 'packages/fixture/cert/a.mjs:4', message: 'pidof -S separates PIDs with 5c 30; got 31320a' }] } }]);
  assert.equal(judge(one('/separates PIDs with 5c 30; got (?:3[0-9])+0a$/m'), { report: viaCase, status: 1 }).ok, true, 'a regex expect matches a case message');

  const passed = judge(one(), { report: report([{ spec: 'a.mjs', status: 'pass' }]), status: 0 });
  assert.equal(passed.ok, false);
  assert.deepEqual(passed.rows, [{ spec: 'a.mjs', result: 'passed', detail: 'a.mjs passed on 1.0.0-1, so the row it names proves nothing there' }]);

  const other = judge(one(), { report: report([{ spec: 'a.mjs', status: 'fail', error: "Error: ModuleNotFoundError: No module named 'numpy'\n    at y" }]), status: 1 });
  assert.equal(other.ok, false, 'a failure without the expected text is a broken negative');
  assert.equal(other.rows[0].result, 'wrong-failure');
  assert.equal(other.rows[0].detail, `a.mjs failed on 1.0.0-1, but not with "a: rc=127": Error: ModuleNotFoundError: No module named 'numpy'`);

  const never = [
    [{ report: null, status: 1 }, /run\.mjs exited 1 without a report; nothing is proven/],
    [{ report: report([], { error: '@ai-ecoverse/slicc-shared-web not found' }), status: 1 }, /the run never reached a\.mjs \(@ai-ecoverse\/slicc-shared-web not found\); nothing is proven/],
    [{ report: report([{ spec: 'tarball-notices', status: 'fail' }]), status: 1 }, /the run never reached a\.mjs; nothing is proven/],
    [{ report: report([{ spec: 'a.mjs', status: 'fail', error: 'no default export' }]), status: 1 }, /never reached a\.mjs/],
    [{ report: report([{ spec: 'a.mjs', status: 'skip' }]), status: 0 }, /never reached a\.mjs/],
    [{ report: { ...report([{ spec: 'a.mjs', status: 'fail', error: 'a: rc=127' }]), tarballs: [{ name: NPM, version: '1.0.0-3' }] }, status: 1 }, /the run certified @ai-ecoverse\/wasm-fixture@1\.0\.0-3, not 1\.0\.0-1/],
    [{ report: { ...report([{ spec: 'a.mjs', status: 'fail', error: 'a: rc=127' }]), tarballs: [] }, status: 1 }, /the run certified no tarball/],
    [{ report: report([{ spec: 'a.mjs', status: 'fail', error: 'a: rc=127' }]), status: 1, sha256: 'e'.repeat(64) }, /tarball has sha256 f{64}, not the fetched e{64}/],
  ];
  for (const [run, want] of never) {
    const v = judge(one(), run);
    assert.equal(v.ok, false, String(want));
    assert.equal(v.rows[0].result, 'not-run', String(want));
    assert.match(v.rows[0].detail, want);
  }
  const half = judge(one('a: rc=127', ['a.mjs', 'b.mjs']), { report: report([{ spec: 'a.mjs', status: 'fail', error: 'a: rc=127' }, { spec: 'b.mjs', status: 'pass' }]), status: 1 });
  assert.deepEqual(half.rows.map((r) => r.result), ['failed', 'passed'], 'every listed spec has to fail');
});

test('certChanged: fetches the merge commit\'s first parent when the shallow checkout lacks it, and lists cert/ files only', () => {
  const calls = [];
  const git = (args) => {
    calls.push(args.join(' '));
    if (args[0] === 'cat-file' && args[1] === '-p') return { status: 0, stdout: `tree ${'1'.repeat(40)}\nparent ${BASE}\nparent ${'b'.repeat(40)}\n`, stderr: '' };
    if (args[0] === 'cat-file') return { status: 1, stdout: '', stderr: '' };
    if (args[0] === 'fetch') return { status: 0, stdout: '', stderr: '' };
    return { status: 0, stdout: 'packages/fixture/cert/meta.json\n', stderr: '' };
  };
  assert.deepEqual(certChanged('fixture', { git }), { base: BASE, files: ['packages/fixture/cert/meta.json'] });
  assert.deepEqual(calls, ['cat-file -p HEAD', `cat-file -e ${BASE}^{commit}`, `fetch --no-tags --depth=1 origin ${BASE}`, `diff --no-renames --name-only ${BASE} HEAD -- packages/fixture/cert/`]);
  assert.throws(() => certChanged('fixture', { git: (a) => (a[1] === '-p' ? { status: 0, stdout: 'tree x\n', stderr: '' } : { status: 0, stdout: '', stderr: '' }) }), /HEAD has no parent commit/);
  assert.throws(() => certChanged('fixture', { base: BASE, git: (a) => ({ status: a[0] === 'fetch' || a[0] === 'cat-file' ? 128 : 0, stdout: '', stderr: 'fatal: could not read Username\n' }) }), /git fetch origin a{40}: fatal: could not read Username/);
  assert.throws(() => certChanged('fixture', { base: BASE, git: (a) => ({ status: a[0] === 'diff' ? 128 : 0, stdout: '', stderr: 'fatal: bad object\n' }) }), /git diff a{40} HEAD: fatal: bad object/);
});

function fixture(t, negatives, { changed = ['packages/fixture/cert/meta.json'], runs = {}, integrity = null, viewVersion = null, extra = {}, fault = () => undefined } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'cert-negatives-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, 'repo');
  mkdirSync(join(repo, 'packages/fixture/cert'), { recursive: true });
  mkdirSync(join(repo, 'packages/fixture/package'), { recursive: true });
  writeFileSync(join(repo, 'packages/fixture/cert/meta.json'), JSON.stringify(negatives === undefined ? { harness: 'slicc-kernel' } : meta(negatives, extra)));
  for (const f of ['a.mjs', 'b.mjs']) writeFileSync(join(repo, 'packages/fixture/cert', f), 'export default async () => {};\n');
  writeFileSync(join(repo, 'packages/fixture/package/package.json'), JSON.stringify({ name: NPM, version: '1.0.0-3' }));
  const nm = join(dir, 'cert-nm', 'node_modules');
  mkdirSync(join(nm, PY), { recursive: true });
  writeFileSync(join(nm, PY, 'package.json'), JSON.stringify({ name: PY, version: '3.15.3-6' }));
  writeFileSync(join(dir, 'cert-nm', 'package.json'), JSON.stringify({ dependencies: { [PY]: '3.15.3-6' } }));
  const tarballs = {};
  const bytes = (v) => (tarballs[v] ??= Buffer.from(`tarball of ${v}`));
  const sri = (b) => `sha512-${createHash('sha512').update(b).digest('base64')}`;
  const calls = [];
  const runsSeen = [];
  const sh = (cmd, args, opts = {}) => {
    calls.push([cmd, ...args].join(' '));
    const faulty = fault(cmd, args);
    if (faulty) return faulty;
    if (cmd === 'git') {
      if (args[0] === 'cat-file' && args[1] === '-p') return { status: 0, stdout: `tree x\nparent ${BASE}\n`, stderr: '' };
      if (args[0] === 'cat-file') return { status: 0, stdout: '', stderr: '' };
      return { status: 0, stdout: changed.join('\n'), stderr: '' };
    }
    if (cmd === 'npm' && args[0] === 'view') {
      const v = args[1].slice(NPM.length + 1);
      return { status: 0, stdout: JSON.stringify({ name: NPM, version: viewVersion ?? v, 'dist.integrity': integrity ?? sri(bytes(v)) }), stderr: '' };
    }
    if (cmd === 'npm' && args[0] === 'pack') {
      const v = args[1].slice(NPM.length + 1);
      const dest = args[args.indexOf('--pack-destination') + 1];
      const filename = `ai-ecoverse-wasm-fixture-${v}.tgz`;
      writeFileSync(join(dest, filename), bytes(v));
      return { status: 0, stdout: JSON.stringify([{ name: NPM, version: v, filename, integrity: sri(bytes(v)) }]), stderr: '' };
    }
    if (cmd === 'npm' && args[0] === 'install') {
      const prefix = args[args.indexOf('--prefix') + 1];
      for (const spec of args.filter((a) => a.startsWith('@'))) {
        const at = spec.lastIndexOf('@');
        mkdirSync(join(prefix, 'node_modules', spec.slice(0, at)), { recursive: true });
        writeFileSync(join(prefix, 'node_modules', spec.slice(0, at), 'package.json'), JSON.stringify({ name: spec.slice(0, at), version: spec.slice(at + 1) }));
      }
      return { status: 0, stdout: '', stderr: '' };
    }
    if (cmd === process.execPath) {
      const at = (n) => args[args.indexOf(n) + 1];
      const tgz = at('--tarball');
      const version = /-(\d+\.\d+\.\d+-\d+)\.tgz$/.exec(tgz)[1];
      const nmDir = opts.env.HOMESCOOP_CERT_NODE_MODULES;
      const python = JSON.parse(readFileSync(join(nmDir, PY, 'package.json'), 'utf8')).version;
      const specs = args.flatMap((a, i) => (a === '--spec' ? [args[i + 1]] : []));
      runsSeen.push({ version, specs, kernel: args.includes('--kernel') ? at('--kernel') : null, nm: nmDir, python, cwd: opts.cwd, stdio: opts.stdio, script: args[0] });
      const results = (runs[version] || (() => ({})))({ python, specs });
      const out = specs.map((spec) => ({ spec, ...(results[spec] || { status: 'fail', error: `AssertionError: ${spec}: rc=127` }) }));
      writeFileSync(at('--json'), JSON.stringify({ tarballs: [{ name: NPM, version, sha256: createHash('sha256').update(readFileSync(tgz)).digest('hex') }], specs: out, error: null }));
      return { status: out.some((s) => s.status === 'fail') ? 1 : 0, stdout: '', stderr: '' };
    }
    throw new Error(`unexpected ${cmd} ${args.join(' ')}`);
  };
  const lines = [];
  const summary = join(dir, 'summary.md');
  const out = join(dir, 'out');
  const go = (...flags) => main(['fixture', '--node-modules', nm, '--out', out, ...flags], { root: repo, env: { GITHUB_STEP_SUMMARY: summary }, sh, log: (l) => lines.push(l), tmp: dir });
  return { dir, nm, out, calls, runsSeen, lines, go, summary: () => (existsSync(summary) ? readFileSync(summary, 'utf8') : ''), verdict: () => lines.filter((l) => /^cert-negatives: (PASS|FAIL)\b/.test(l)) };
}

test('main: no negatives, or a cert/ this PR does not change, adds no run (and no npm call)', (t) => {
  const none = fixture(t, undefined);
  assert.equal(none.go('--browser', 'run'), 0);
  assert.deepEqual(none.verdict(), ['cert-negatives: PASS fixture: cert/meta.json lists no negatives']);
  assert.deepEqual(none.calls, [], 'no git, no npm');
  const same = fixture(t, [entry()], { changed: [] });
  assert.equal(same.go('--browser', 'run'), 0);
  assert.deepEqual(same.verdict(), ['cert-negatives: PASS fixture: cert/ is unchanged against aaaaaaaaaaaa, so its 1 negative run(s) are not repeated']);
  assert.deepEqual(same.calls.filter((c) => !c.startsWith('git ')), []);
  assert.equal(same.summary(), '');
});

test('main: each listed version is fetched, integrity-checked and run with only its specs, on the cert kernel or its own', (t) => {
  const f = fixture(t, [entry({ specs: ['a.mjs', 'b.mjs'] }), entry({ version: '1.0.0-2', expect: '/b\\.mjs: rc=12\\d/', specs: ['b.mjs'], kernel: '@ai-ecoverse/slicc-kernel@1.132.1' })]);
  assert.equal(f.go('--browser', 'run'), 0, f.lines.join('\n'));
  assert.deepEqual(f.verdict(), ['cert-negatives: PASS fixture: 3 negative row(s) on 2 older version(s) failed as expected']);
  assert.deepEqual(
    f.calls.filter((c) => c.startsWith('npm ')).map((c) => c.replace(/--pack-destination \S+/, '--pack-destination <dir>')),
    [
      `npm view ${NPM}@1.0.0-1 name version dist.integrity --json`,
      `npm pack ${NPM}@1.0.0-1 --pack-destination <dir> --json`,
      `npm view ${NPM}@1.0.0-2 name version dist.integrity --json`,
      `npm pack ${NPM}@1.0.0-2 --pack-destination <dir> --json`,
    ],
  );
  assert.deepEqual(f.runsSeen.map(({ version, specs, kernel, nm, stdio }) => ({ version, specs, kernel, nm, stdio })), [
    { version: '1.0.0-1', specs: ['a.mjs', 'b.mjs'], kernel: null, nm: f.nm, stdio: 'inherit' },
    { version: '1.0.0-2', specs: ['b.mjs'], kernel: '@ai-ecoverse/slicc-kernel@1.132.1', nm: f.nm, stdio: 'inherit' },
  ]);
  assert.ok(f.runsSeen.every((r) => r.script.endsWith(join('scripts', 'browser-cert', 'run.mjs'))));
  assert.ok(f.lines.includes('cert-negatives: fixture@1.0.0-1 a.mjs: failed as expected: AssertionError: a.mjs: rc=127'));
  assert.match(f.summary(), /\| 1\.0\.0-2 \| @ai-ecoverse\/slicc-kernel@1\.132\.1 \| the cert's \| b\.mjs \| failed as expected \| AssertionError: b\.mjs: rc=127 \|/);
  const saved = JSON.parse(readFileSync(join(f.out, 'negatives.json'), 'utf8'));
  assert.deepEqual(saved.results.map((r) => [r.version, r.ok, r.tarball.integrity.startsWith('sha512-')]), [['1.0.0-1', true, true], ['1.0.0-2', true, true]]);
  assert.deepEqual(readdirSync(f.out).sort(), ['0-1.0.0-1.json', '1-1.0.0-2.json', 'negatives.json']);
  assert.deepEqual(readdirSync(f.dir).filter((d) => d.startsWith('homescoop-cert-negatives-')), [], 'the work directory is removed');
});

test('NEGATIVE: a listed negative that passes fails the job, naming the version and the spec', (t) => {
  const f = fixture(t, [entry({ specs: ['a.mjs', 'b.mjs'] })], { runs: { '1.0.0-1': () => ({ 'b.mjs': { status: 'pass' } }) } });
  assert.equal(f.go('--browser', 'run'), 1);
  assert.deepEqual(f.verdict(), ['cert-negatives: FAIL fixture: 1 of 2 negative row(s) proved nothing: 1.0.0-1 b.mjs passed']);
  assert.ok(f.lines.includes('::error::fixture@1.0.0-1 b.mjs: PASSED: proves nothing: b.mjs passed on 1.0.0-1, so the row it names proves nothing there'));
  assert.match(f.summary(), /\| 1\.0\.0-1 \| the cert kernel \| the cert's \| b\.mjs \| PASSED: proves nothing \|/);
});

test('NEGATIVE: a negative that fails for another reason than its expect is rejected, like one that passes', (t) => {
  const f = fixture(t, [entry({ expect: 'numpy-config: command not found' })], {
    runs: { '1.0.0-1': () => ({ 'a.mjs': { status: 'fail', error: "AssertionError: import numpy: ModuleNotFoundError: No module named 'numpy'" } }) },
  });
  assert.equal(f.go('--browser', 'run'), 1);
  assert.deepEqual(f.verdict(), ['cert-negatives: FAIL fixture: 1 of 1 negative row(s) proved nothing: 1.0.0-1 a.mjs failed for another reason']);
  assert.ok(f.lines.some((l) => l.startsWith('::error::fixture@1.0.0-1 a.mjs: failed for another reason: a.mjs failed on 1.0.0-1, but not with "numpy-config: command not found"')));
});

test('needsInstall: the entry runs on a copy of the cert harness with its own pins, and the cert harness is left alone', (t) => {
  const f = fixture(t, [entry({ expect: 'command not found', needsInstall: [`${PY}@3.14.2-27`] }), entry({ version: '1.0.0-2', expect: 'command not found' })], {
    runs: {
      '1.0.0-1': ({ python }) => ({ 'a.mjs': python === '3.14.2-27' ? { status: 'fail', error: 'a: command not found' } : { status: 'fail', error: 'nested python' } }),
      '1.0.0-2': ({ python }) => ({ 'a.mjs': { status: 'fail', error: `a: command not found on ${python}` } }),
    },
  });
  assert.equal(f.go('--browser', 'run'), 0, f.lines.join('\n'));
  const copy = `${dirname(f.nm)}-negative-0`;
  assert.ok(f.calls.includes(`npm install --prefix ${copy} --no-fund --no-audit ${PY}@3.14.2-27`));
  assert.deepEqual(f.runsSeen.map((r) => [r.version, r.nm, r.python]), [
    ['1.0.0-1', join(copy, 'node_modules'), '3.14.2-27'],
    ['1.0.0-2', f.nm, '3.15.3-6'],
  ]);
  assert.equal(JSON.parse(readFileSync(join(f.nm, PY, 'package.json'), 'utf8')).version, '3.15.3-6');
  assert.equal(existsSync(copy), false, 'the copy is removed after its run');
  assert.match(f.summary(), /\| 1\.0\.0-1 \| the cert kernel \| @ai-ecoverse\/wasix-python@3\.14\.2-27 \| a\.mjs \| failed as expected \|/);
  const without = fixture(t, [entry({ expect: 'command not found' })], { runs: { '1.0.0-1': ({ python }) => ({ 'a.mjs': { status: 'fail', error: python === '3.14.2-27' ? 'a: command not found' : 'nested python' } }) } });
  assert.equal(without.go('--browser', 'run'), 1, 'without the override the same entry fails for another reason');
});

test('NEGATIVE: a tarball whose integrity is not the registry\'s, or a version npm resolves to something else, is never run', (t) => {
  const bad = fixture(t, [entry()], { integrity: `sha512-${Buffer.alloc(64).toString('base64')}` });
  assert.equal(bad.go('--browser', 'run'), 1);
  assert.deepEqual(bad.runsSeen, []);
  assert.ok(bad.lines.some((l) => /^::error::fixture@1\.0\.0-1 a\.mjs: never ran: proves nothing: ai-ecoverse-wasm-fixture-1\.0\.0-1\.tgz: integrity sha512-\S+ is not the registry's sha512-A+=*; nothing is proven$/.test(l)), bad.lines.join('\n'));
  const moved = fixture(t, [entry()], { viewVersion: '1.0.0-2' });
  assert.equal(moved.go('--browser', 'run'), 1);
  assert.deepEqual(moved.runsSeen, []);
  assert.ok(moved.lines.some((l) => l.includes('not exactly @ai-ecoverse/wasm-fixture@1.0.0-1')));
});

test('NEGATIVE: negatives on a leg without the browser cert, a malformed list, or a missing harness fail', (t) => {
  const skip = fixture(t, [entry()]);
  assert.equal(skip.go('--browser', 'skip'), 1);
  assert.deepEqual(skip.verdict(), ['cert-negatives: FAIL fixture: no browser cert to run the negatives in']);
  const malformed = fixture(t, [entry({ version: 'latest' })]);
  assert.equal(malformed.go('--browser', 'run'), 1);
  assert.ok(malformed.lines.includes('::error::packages/fixture/cert/meta.json: negatives[0] version "latest" is not an exact version (no range, tag or v prefix)'));
  assert.deepEqual(malformed.calls, []);
  const f = fixture(t, [entry()]);
  const code = main(['fixture', '--node-modules', join(f.dir, 'nope')], { root: join(f.dir, 'repo'), env: {}, sh: (c, a) => (c === 'git' && a[1] === '-p' ? { status: 0, stdout: `parent ${BASE}\n` } : { status: 0, stdout: 'packages/fixture/cert/meta.json' }), log: (l) => f.lines.push(l) });
  assert.equal(code, 1);
  assert.match(f.lines.join('\n'), /cert-negatives: FAIL fixture: no cert harness/);
  assert.equal(main(['--browser'], { log: () => {} }), 2);
});

test('NEGATIVE: npm or git trouble fails closed, and nothing runs', (t) => {
  const cases = [
    [(c, a) => (c === 'npm' && a[0] === 'view' ? { status: 1, stdout: '', stderr: 'npm error code E404\n' } : undefined), /npm view @ai-ecoverse\/wasm-fixture@1\.0\.0-1: npm error code E404/],
    [(c, a) => (c === 'npm' && a[0] === 'view' ? { status: 0, stdout: '', stderr: '' } : undefined), /npm view @ai-ecoverse\/wasm-fixture@1\.0\.0-1 printed no JSON/],
    [(c, a) => (c === 'npm' && a[0] === 'view' ? { status: 0, stdout: JSON.stringify({ name: NPM, version: '1.0.0-1' }), stderr: '' } : undefined), /the registry has no sha512 dist\.integrity/],
    [(c, a) => (c === 'npm' && a[0] === 'pack' ? { status: 1, stdout: '', stderr: '' } : undefined), /npm pack @ai-ecoverse\/wasm-fixture@1\.0\.0-1: exit 1/],
    [(c, a) => (c === 'npm' && a[0] === 'pack' ? { status: 0, stdout: JSON.stringify([{ name: NPM, version: '1.0.0-2', filename: 'x.tgz' }]), stderr: '' } : undefined), /npm pack @ai-ecoverse\/wasm-fixture@1\.0\.0-1 packed @ai-ecoverse\/wasm-fixture@1\.0\.0-2/],
    [(c, a) => (c === 'npm' && a[0] === 'pack' ? { status: 0, stdout: '[]', stderr: '' } : undefined), /packed nothing/],
    [(c, a) => (c === 'npm' && a[0] === 'install' ? { status: 1, stdout: '', stderr: 'npm error ERESOLVE\n' } : undefined), /npm install @ai-ecoverse\/wasix-python@3\.14\.2-27: npm error ERESOLVE/],
    [(c, a) => (c === 'npm' && a[0] === 'install' ? { status: 0, stdout: '', stderr: '' } : undefined), /needsInstall @ai-ecoverse\/wasix-python@3\.14\.2-27: node_modules has @ai-ecoverse\/wasix-python@3\.15\.3-6/],
  ];
  for (const [fault, want] of cases) {
    const f = fixture(t, [entry({ needsInstall: [`${PY}@3.14.2-27`] })], { fault });
    assert.equal(f.go('--browser', 'run'), 1, String(want));
    assert.deepEqual(f.runsSeen, [], String(want));
    assert.ok(f.lines.some((l) => l.startsWith('::error::fixture@1.0.0-1 a.mjs: never ran: proves nothing: ') && want.test(l)), `${want}\n${f.lines.join('\n')}`);
    assert.equal(existsSync(`${dirname(f.nm)}-negative-0`), false, 'a failed override leaves no copy behind');
  }
  const git = fixture(t, [entry()], { fault: (c, a) => (c === 'git' && a[0] === 'diff' ? { status: 128, stdout: '', stderr: 'fatal: bad object\n' } : undefined) });
  assert.equal(git.go('--browser', 'run'), 1);
  assert.deepEqual(git.verdict(), ['cert-negatives: FAIL fixture: cert/ change unknown']);
  assert.ok(git.lines.includes(`::error::fixture: cannot tell whether cert/ changed: git diff ${BASE} HEAD: fatal: bad object`));
  const unreadable = fixture(t, [entry()]);
  writeFileSync(join(unreadable.dir, 'repo/packages/fixture/cert/meta.json'), '{');
  assert.equal(unreadable.go(), 1);
  assert.deepEqual(unreadable.verdict(), ['cert-negatives: FAIL fixture: cannot read its cert/meta.json or package.json']);
  assert.equal(main(['fixture', 'extra'], { log: () => {} }), 2);
});

test('defaultSh: a command\'s status and output, or the spawn error for one that is not there', () => {
  assert.deepEqual(defaultSh(process.execPath, ['-e', 'process.stdout.write("out"); process.stderr.write("err"); process.exit(3)']), { status: 3, stdout: 'out', stderr: 'err' });
  const missing = defaultSh(join(tmpdir(), 'cert-negatives-no-such-command'), []);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /ENOENT/);
});

test('summaryTable: pipes and newlines in a detail do not break the table', () => {
  const table = summaryTable('p', [{ version: '1.0.0-1', kernel: null, needsInstall: [], rows: [{ spec: 'a.mjs', result: 'wrong-failure', detail: 'x | y\n  z' }] }]);
  assert.match(table, /\| 1\.0\.0-1 \| the cert kernel \| the cert's \| a\.mjs \| failed for another reason \| x \\\| y z \|\n$/);
});

test('the CLI prints its verdict for gate.mjs: a real package without negatives passes with no network and no git', () => {
  const pkg = readdirSync(join(root, 'packages')).find((p) => {
    const file = join(root, 'packages', p, 'cert', 'meta.json');
    return existsSync(file) && JSON.parse(readFileSync(file, 'utf8')).negatives === undefined;
  });
  const env = { ...process.env, PATH: '/nonexistent' };
  delete env.GITHUB_STEP_SUMMARY;
  const r = spawnSync(process.execPath, [join(root, 'scripts/gate.mjs'), 'cert-negatives', '--', process.execPath, join(root, 'scripts/cert-negatives.mjs'), pkg, '--browser', 'run'], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(`^cert-negatives: PASS ${pkg}: cert/meta\\.json lists no negatives$`, 'm'));
});

test('every cert/meta.json negatives list in the repo is valid: exact older versions, specs in cert/, an expect', () => {
  const bad = [];
  for (const pkg of readdirSync(join(root, 'packages'))) {
    const file = join(root, 'packages', pkg, 'cert', 'meta.json');
    if (!existsSync(file)) continue;
    const m = JSON.parse(readFileSync(file, 'utf8'));
    if (m.negatives === undefined) continue;
    const specs = readdirSync(join(root, 'packages', pkg, 'cert')).filter((f) => f.endsWith('.mjs'));
    const { version } = JSON.parse(readFileSync(join(root, 'packages', pkg, 'package', 'package.json'), 'utf8'));
    bad.push(...parseNegatives(m, { pkg, specs, version }).errors);
  }
  assert.deepEqual(bad, []);
});

test('ladder-build: the cert job runs the negatives through gate.mjs after the host cert, for every leg, with no new permission', () => {
  const cert = job('cert');
  const steps = cert.split('\n      - ').map((s) => s.trim());
  const at = steps.findIndex((s) => s.startsWith('name: Cert NEGATIVE rows on older published versions'));
  const host = steps.findIndex((s) => s.startsWith('name: Host cert (cert/meta.json ci commands)'));
  const upload = steps.findIndex((s) => s.startsWith('uses: actions/upload-artifact@'));
  assert.ok(at > host && host > 0 && upload > at, 'after the host cert, before the cert report upload');
  const step = steps[at];
  assert.doesNotMatch(step, /^\s*if:/m, 'the script decides; it prints a verdict on every leg');
  assert.match(step, /node scripts\/gate\.mjs cert-negatives -- node scripts\/cert-negatives\.mjs "\$\{\{ matrix\.package \}\}"/);
  assert.match(step, /--browser "\$BROWSER"/);
  assert.match(step, /BROWSER: \$\{\{ steps\.plan\.outputs\.browser \}\}/);
  assert.match(step, /--node-modules "\$RUNNER_TEMP\/homescoop-browser-cert-nm\/node_modules"/);
  assert.match(step, /--out "\$RUNNER_TEMP\/cert-report\/negatives"/);
  assert.doesNotMatch(step, /secrets\.|github\.token|GH_TOKEN|GITHUB_TOKEN/);
  assert.match(cert, /\n {4}permissions:\n {6}contents: read\n {4}steps:/);
  assert.match(cert, /CERT_NM="\$\{RUNNER_TEMP\}\/homescoop-browser-cert-nm"/, 'the browser cert installs the harness the negatives reuse');
  assert.match(cert, /PROBE="\$\{RUNNER_TEMP\}\/bcert-probe"/);
});

