#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCertMeta } from './browser-cert/cert-meta.mjs';
import { compareVersions } from './npm-parity.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const GATE = 'cert-negatives';
const KEYS = ['version', 'specs', 'expect', 'kernel', 'needsInstall', 'why'];
const HOST_HARNESSES = ['host-node', 'host-smoke'];
const EXACT = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const KERNEL = /^@ai-ecoverse\/slicc-kernel@(.+)$/;
const NPM_SPEC = /^(@[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*)@(.+)$/;
const SPEC_FILE = /^[\w-][\w.-]*\.mjs$/;
const RESULTS = { failed: 'failed as expected', passed: 'PASSED: proves nothing', 'wrong-failure': 'failed for another reason', 'not-run': 'never ran: proves nothing' };

export function exactVersion(v) {
  return typeof v === 'string' && EXACT.test(v);
}

export function parseExpect(value) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('expect is not a non-empty string (the text, or a /regex/flags, that the failing spec prints)');
  }
  const m = /^\/(.+)\/([imsu]*)$/s.exec(value);
  if (!m) return { text: value };
  try {
    new RegExp(m[1], m[2]);
  } catch (err) {
    throw new Error(`expect ${value} is not a regular expression: ${err.message}`);
  }
  return { re: m[1], flags: m[2] };
}

export function expectMatches(expect, text) {
  return expect.text !== undefined ? text.includes(expect.text) : new RegExp(expect.re, expect.flags).test(text);
}

export function expectLabel(expect) {
  return expect.text !== undefined ? JSON.stringify(expect.text) : `/${expect.re}/${expect.flags}`;
}

function needsInstallProblems(list, needs) {
  if (!Array.isArray(list) || !list.length) return ['needsInstall is not a non-empty list of npm specs'];
  const out = [];
  const names = [];
  for (const s of list) {
    const m = typeof s === 'string' ? NPM_SPEC.exec(s) : null;
    if (!m || !exactVersion(m[2])) {
      out.push(`needsInstall ${JSON.stringify(s)} is not an exact @scope/name@<version>`);
      continue;
    }
    if (!needs.includes(m[1])) out.push(`needsInstall ${m[1]} is not in needs, so run.mjs would not mount it`);
    if (names.includes(m[1])) out.push(`needsInstall names ${m[1]} twice`);
    names.push(m[1]);
  }
  return out;
}

function specsProblems(list, have) {
  if (!Array.isArray(list) || !list.length || list.some((s) => typeof s !== 'string' || !SPEC_FILE.test(s))) {
    return ['specs is not a non-empty list of spec file names in cert/'];
  }
  const out = [];
  const twice = [...new Set(list.filter((s, i) => list.indexOf(s) !== i))];
  if (twice.length) out.push(`specs lists ${twice.join(', ')} twice`);
  const absent = list.filter((s) => !have.includes(s));
  if (absent.length) out.push(`specs ${absent.join(', ')} not in cert/`);
  return out;
}

function entryProblems(e, { specs, version, needs }) {
  const out = [];
  const unknown = Object.keys(e).filter((k) => !KEYS.includes(k));
  if (unknown.length) out.push(`has unknown key(s) ${unknown.join(', ')}`);
  if (!exactVersion(e.version)) out.push(`version ${JSON.stringify(e.version)} is not an exact version (no range, tag or v prefix)`);
  else if (exactVersion(version) && compareVersions(e.version, version) >= 0) out.push(`version ${e.version} is not older than this pull request's ${version}`);
  out.push(...specsProblems(e.specs, specs));
  try {
    parseExpect(e.expect);
  } catch (err) {
    out.push(err.message);
  }
  if (e.kernel !== undefined) {
    const m = typeof e.kernel === 'string' ? KERNEL.exec(e.kernel) : null;
    if (!m || !exactVersion(m[1])) out.push('kernel is not an exact @ai-ecoverse/slicc-kernel@<version>');
  }
  if (e.needsInstall !== undefined) out.push(...needsInstallProblems(e.needsInstall, needs));
  if (e.why !== undefined && (typeof e.why !== 'string' || !e.why.trim())) out.push('why is not a non-empty string');
  return out;
}

export function parseNegatives(meta, { pkg, specs = [], version = null } = {}) {
  const where = `packages/${pkg}/cert/meta.json: negatives`;
  const list = meta?.negatives;
  if (list === undefined) return { entries: [], errors: [] };
  if (!Array.isArray(list) || !list.length) return { entries: [], errors: [`${where} is not a non-empty list`] };
  const errors = [];
  if (HOST_HARNESSES.includes(meta.harness || '')) errors.push(`${where}: harness ${meta.harness} runs no browser specs, so no negative can run`);
  const needs = Array.isArray(meta.needs) ? meta.needs : [];
  const entries = [];
  list.forEach((e, index) => {
    if (!e || typeof e !== 'object' || Array.isArray(e)) {
      errors.push(`${where}[${index}] is not an object`);
      return;
    }
    const bad = entryProblems(e, { specs, version, needs });
    if (bad.length) {
      errors.push(...bad.map((b) => `${where}[${index}] ${b}`));
      return;
    }
    entries.push({
      index,
      version: e.version,
      specs: [...e.specs],
      expect: parseExpect(e.expect),
      kernel: e.kernel || null,
      needsInstall: [...(e.needsInstall || [])],
      why: e.why || null,
    });
  });
  return { entries: errors.length ? [] : entries, errors };
}

const firstLine = (s) => String(s ?? '').split('\n').find((l) => l.trim()) ?? '';
const clip = (s, n = 300) => (s.length > n ? `${s.slice(0, n)}…` : s);

export function specOutput(r) {
  return [r.error, ...(r.cases?.fail || []).flatMap((f) => [f.id, f.message]), r.crash?.message]
    .filter((s) => typeof s === 'string' && s)
    .join('\n');
}

function lostRun(entry, { report, status, sha256 }) {
  if (!report) return `run.mjs exited ${status ?? 'by signal'} without a report`;
  const t = report.tarballs?.[0];
  if (!t || t.version !== entry.version) return `the run certified ${t ? `${t.name}@${t.version}` : 'no tarball'}, not ${entry.version}`;
  if (sha256 && t.sha256 !== sha256) return `the run's tarball has sha256 ${t.sha256}, not the fetched ${sha256}`;
  return null;
}

function judgeSpec(entry, spec, report) {
  const r = (report.specs || []).find((s) => s.spec === spec);
  if (!r || r.error === 'no default export' || (r.status !== 'pass' && r.status !== 'fail')) {
    const why = report.error ? ` (${clip(firstLine(report.error), 200)})` : '';
    return { spec, result: 'not-run', detail: `the run never reached ${spec}${why}; nothing is proven` };
  }
  if (r.status === 'pass') {
    return { spec, result: 'passed', detail: `${spec} passed on ${entry.version}, so the row it names proves nothing there` };
  }
  const out = specOutput(r);
  if (!expectMatches(entry.expect, out)) {
    return { spec, result: 'wrong-failure', detail: `${spec} failed on ${entry.version}, but not with ${expectLabel(entry.expect)}: ${clip(firstLine(out))}` };
  }
  const line = out.split('\n').find((l) => expectMatches(entry.expect, l)) || firstLine(out);
  return { spec, result: 'failed', detail: clip(line.trim()) };
}

export function judge(entry, { report = null, status = null, sha256 = null } = {}) {
  const lost = lostRun(entry, { report, status, sha256 });
  const rows = entry.specs.map((spec) => (lost ? { spec, result: 'not-run', detail: `${lost}; nothing is proven` } : judgeSpec(entry, spec, report)));
  return { ok: rows.every((r) => r.result === 'failed'), rows };
}

export function certChanged(pkg, { base = '', git }) {
  let from = base;
  if (!from) {
    const head = git(['cat-file', '-p', 'HEAD']);
    from = head.status === 0 ? /^parent ([0-9a-f]{40,64})$/m.exec(head.stdout)?.[1] : '';
    if (!from) throw new Error('HEAD has no parent commit to compare cert/ with');
  }
  if (git(['cat-file', '-e', `${from}^{commit}`]).status !== 0) {
    const f = git(['fetch', '--no-tags', '--depth=1', 'origin', from]);
    if (f.status !== 0) throw new Error(`git fetch origin ${from}: ${firstLine(f.stderr) || `exit ${f.status}`}`);
  }
  const d = git(['diff', '--no-renames', '--name-only', from, 'HEAD', '--', `packages/${pkg}/cert/`]);
  if (d.status !== 0) throw new Error(`git diff ${from} HEAD: ${firstLine(d.stderr) || `exit ${d.status}`}`);
  return { base: from, files: d.stdout.split('\n').map((s) => s.trim()).filter(Boolean) };
}

function json(text, what) {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${what} printed no JSON`);
  }
}

export function fetchVersion(npmName, version, dir, sh) {
  const spec = `${npmName}@${version}`;
  const view = sh('npm', ['view', spec, 'name', 'version', 'dist.integrity', '--json']);
  if (view.status !== 0) throw new Error(`npm view ${spec}: ${firstLine(view.stderr) || `exit ${view.status}`}`);
  const info = json(view.stdout, `npm view ${spec}`);
  if (!info || Array.isArray(info) || info.name !== npmName || info.version !== version) {
    throw new Error(`npm view ${spec} answered ${clip(JSON.stringify(info), 200)}, not exactly ${spec}`);
  }
  const want = info['dist.integrity'];
  if (typeof want !== 'string' || !want.startsWith('sha512-')) throw new Error(`npm view ${spec}: the registry has no sha512 dist.integrity`);
  mkdirSync(dir, { recursive: true });
  const pack = sh('npm', ['pack', spec, '--pack-destination', dir, '--json']);
  if (pack.status !== 0) throw new Error(`npm pack ${spec}: ${firstLine(pack.stderr) || `exit ${pack.status}`}`);
  const packed = json(pack.stdout, `npm pack ${spec}`)?.[0];
  if (!packed || packed.name !== npmName || packed.version !== version || typeof packed.filename !== 'string') {
    throw new Error(`npm pack ${spec} packed ${packed ? `${packed.name}@${packed.version}` : 'nothing'}`);
  }
  const file = join(dir, packed.filename);
  const bytes = readFileSync(file);
  const integrity = `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
  if (integrity !== want) throw new Error(`${packed.filename}: integrity ${integrity} is not the registry's ${want}`);
  return { file, integrity, sha256: createHash('sha256').update(bytes).digest('hex') };
}

export function overrideModules(nodeModules, entry, sh) {
  if (!entry.needsInstall.length) return { nodeModules, prefix: null };
  const base = dirname(resolve(nodeModules));
  const prefix = `${base}-negative-${entry.index}`;
  rmSync(prefix, { recursive: true, force: true });
  try {
    cpSync(base, prefix, { recursive: true, verbatimSymlinks: true });
    const r = sh('npm', ['install', '--prefix', prefix, '--no-fund', '--no-audit', ...entry.needsInstall]);
    if (r.status !== 0) throw new Error(`npm install ${entry.needsInstall.join(' ')}: ${firstLine(r.stderr) || `exit ${r.status}`}`);
    for (const spec of entry.needsInstall) {
      const [, name, version] = NPM_SPEC.exec(spec);
      let got = null;
      try {
        got = JSON.parse(readFileSync(join(prefix, 'node_modules', name, 'package.json'), 'utf8')).version;
      } catch {}
      if (got !== version) throw new Error(`needsInstall ${spec}: node_modules has ${name}@${got ?? 'nothing'}`);
    }
  } catch (err) {
    rmSync(prefix, { recursive: true, force: true });
    throw err;
  }
  return { nodeModules: join(prefix, 'node_modules'), prefix };
}

function runEntry(entry, ctx) {
  const { pkg, npmName, root, env, sh, work, reports, nodeModules, log } = ctx;
  const out = { index: entry.index, version: entry.version, kernel: entry.kernel, needsInstall: entry.needsInstall, expect: expectLabel(entry.expect), why: entry.why };
  let prefix = null;
  try {
    const tarball = fetchVersion(npmName, entry.version, join(work, `v${entry.index}`), sh);
    out.tarball = { integrity: tarball.integrity, sha256: tarball.sha256 };
    log(`${GATE}: ${npmName}@${entry.version} fetched, integrity ${tarball.integrity} matches the registry's`);
    const mods = overrideModules(nodeModules, entry, sh);
    prefix = mods.prefix;
    const report = join(reports, `${entry.index}-${entry.version}.json`);
    rmSync(report, { force: true });
    const argv = [join(root, 'scripts/browser-cert/run.mjs'), '--package', pkg, '--tarball', tarball.file, '--json', report];
    for (const s of entry.specs) argv.push('--spec', s);
    if (entry.kernel) argv.push('--kernel', entry.kernel);
    log(`::group::${GATE}: ${pkg}@${entry.version} ${entry.specs.join(' ')}`);
    const r = sh(process.execPath, argv, { cwd: root, env: { ...env, HOMESCOOP_CERT_NODE_MODULES: mods.nodeModules }, stdio: 'inherit' });
    log('::endgroup::');
    let parsed = null;
    try {
      parsed = JSON.parse(readFileSync(report, 'utf8'));
    } catch {}
    out.status = r.status;
    Object.assign(out, judge(entry, { report: parsed, status: r.status, sha256: tarball.sha256 }));
  } catch (err) {
    out.error = err.message;
    out.ok = false;
    out.rows = entry.specs.map((spec) => ({ spec, result: 'not-run', detail: `${err.message}; nothing is proven` }));
  } finally {
    if (prefix) rmSync(prefix, { recursive: true, force: true });
  }
  return out;
}

const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');

export function summaryTable(pkg, results) {
  const lines = [
    `### ${pkg}: cert NEGATIVE rows on older published versions (cert/meta.json negatives)`,
    '',
    '| version | kernel | needsInstall | spec | result | detail |',
    '| --- | --- | --- | --- | --- | --- |',
  ];
  for (const r of results) {
    for (const row of r.rows) {
      lines.push(`| ${cell(r.version)} | ${cell(r.kernel || 'the cert kernel')} | ${cell(r.needsInstall.length ? r.needsInstall.join(' ') : "the cert's")} | ${cell(row.spec)} | ${cell(RESULTS[row.result])} | ${cell(row.detail)} |`);
    }
  }
  return `${lines.join('\n')}\n`;
}

function parseArgs(argv) {
  const out = { pkg: '', browser: '', base: '', nodeModules: '', out: '', manifest: '' };
  const flags = { '--browser': 'browser', '--base': 'base', '--node-modules': 'nodeModules', '--out': 'out', '--manifest': 'manifest' };
  for (let i = 0; i < argv.length; i++) {
    const key = flags[argv[i]];
    if (key) out[key] = argv[++i] ?? '';
    else if (!out.pkg && !argv[i].startsWith('--')) out.pkg = argv[i];
    else return null;
  }
  return out.pkg ? out : null;
}

export function defaultSh(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });
  return { status: r.status ?? 1, stdout: r.stdout || '', stderr: r.stderr || (r.error ? r.error.message : '') };
}

function manifestOf(root, pkg, file) {
  const path = file || join(root, 'packages', pkg, 'package', 'package.json');
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function main(argv, io = {}) {
  const { root = ROOT, env = process.env, sh = defaultSh, log = console.log, tmp = tmpdir() } = io;
  const opts = parseArgs(argv);
  if (!opts) {
    log('usage: cert-negatives.mjs <package> [--browser run|skip|blocked] [--manifest <package.json>] [--node-modules <dir>] [--base <commit>] [--out <dir>]');
    return 2;
  }
  const { pkg } = opts;
  const summary = (text) => env.GITHUB_STEP_SUMMARY && appendFileSync(env.GITHUB_STEP_SUMMARY, text);
  const fail = (problems, verdict) => {
    for (const p of problems) log(`::error::${p}`);
    summary(`${problems.map((p) => `- ${p}`).join('\n')}\n`);
    log(`${GATE}: FAIL ${pkg}: ${verdict}`);
    return 1;
  };
  let meta;
  let manifest;
  try {
    meta = readCertMeta(join(root, 'packages', pkg, 'cert', 'meta.json'), `packages/${pkg}/cert/meta.json`);
    if (meta.negatives !== undefined) manifest = manifestOf(root, pkg, opts.manifest);
  } catch (err) {
    return fail([err.message], 'cannot read its cert/meta.json or package.json');
  }
  if (meta.negatives === undefined) {
    log(`${GATE}: PASS ${pkg}: cert/meta.json lists no negatives`);
    return 0;
  }
  const certDir = join(root, 'packages', pkg, 'cert');
  const specs = readdirSync(certDir).filter((f) => f.endsWith('.mjs'));
  const { entries, errors } = parseNegatives(meta, { pkg, specs, version: manifest.version });
  if (errors.length) return fail(errors, `${errors.length} problem(s) in cert/meta.json negatives`);
  if (opts.browser && opts.browser !== 'run') {
    return fail([`${pkg}: cert/meta.json lists ${entries.length} negative(s), but this cert leg runs no browser specs (browser ${opts.browser})`], 'no browser cert to run the negatives in');
  }
  let changed;
  try {
    changed = certChanged(pkg, { base: opts.base, git: (args) => sh('git', args, { cwd: root }) });
  } catch (err) {
    return fail([`${pkg}: cannot tell whether cert/ changed: ${err.message}`], 'cert/ change unknown');
  }
  if (!changed.files.length) {
    log(`${GATE}: PASS ${pkg}: cert/ is unchanged against ${changed.base.slice(0, 12)}, so its ${entries.length} negative run(s) are not repeated`);
    return 0;
  }
  const nodeModules = opts.nodeModules || env.HOMESCOOP_CERT_NODE_MODULES || '';
  if (!nodeModules || !existsSync(nodeModules)) {
    return fail([`${pkg}: no cert harness node_modules (${nodeModules || 'neither --node-modules nor HOMESCOOP_CERT_NODE_MODULES'}); the negatives run after the browser cert installed it`], 'no cert harness');
  }
  const work = mkdtempSync(join(tmp, 'homescoop-cert-negatives-'));
  const reports = opts.out ? resolve(opts.out) : join(work, 'reports');
  mkdirSync(reports, { recursive: true });
  const ctx = { pkg, npmName: manifest.name, root, env, sh, work, reports, nodeModules, log };
  let results;
  try {
    results = entries.map((entry) => runEntry(entry, ctx));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  if (opts.out) writeFileSync(join(reports, 'negatives.json'), `${JSON.stringify({ package: pkg, npm: manifest.name, changed: changed.files, results }, null, 2)}\n`);
  summary(summaryTable(pkg, results));
  const rows = results.flatMap((r) => r.rows.map((row) => ({ ...row, version: r.version })));
  for (const row of rows) {
    const line = `${pkg}@${row.version} ${row.spec}: ${RESULTS[row.result]}: ${row.detail}`;
    log(row.result === 'failed' ? `${GATE}: ${line}` : `::error::${line}`);
  }
  const bad = rows.filter((row) => row.result !== 'failed');
  if (bad.length) {
    const what = bad.map((row) => `${row.version} ${row.spec} ${row.result === 'passed' ? 'passed' : row.result === 'wrong-failure' ? 'failed for another reason' : 'never ran'}`);
    log(`${GATE}: FAIL ${pkg}: ${bad.length} of ${rows.length} negative row(s) proved nothing: ${what.join('; ')}`);
    return 1;
  }
  log(`${GATE}: PASS ${pkg}: ${rows.length} negative row(s) on ${results.length} older version(s) failed as expected`);
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) process.exit(main(process.argv.slice(2)));
