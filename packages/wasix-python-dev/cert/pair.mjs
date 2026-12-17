import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const DEV = '@ai-ecoverse/wasix-python-dev';
const RUNTIME = '@ai-ecoverse/wasix-python';
const THIRD_PARTY = /^(rl_|readline$|add_history$|history_|tgetent$|tgetstr$|tputs$|SSL_|EVP_|OPENSSL_|CRYPTO_|inflate|deflate|crc32$|adler32$|BZ2_|lzma_|sqlite3_|ffi_|XML_|mpd_|Hacl_)/;

const json = (f) => JSON.parse(readFileSync(f, 'utf8'));
const sha256 = (b) => createHash('sha256').update(b).digest('hex');

function sh(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')}: ${r.status}\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
}

function unpack(tgz, dir) {
  mkdirSync(dir, { recursive: true });
  sh('tar', ['-xzf', tgz, '-C', dir]);
  return join(dir, 'package');
}

function files(dir, rel = '') {
  const out = [];
  for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
    const path = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...files(dir, path));
    else out.push(path);
  }
  return out.sort();
}

export function armap(buf) {
  if (buf.toString('latin1', 0, 8) !== '!<arch>\n') throw new Error('not an ar archive');
  if (buf.toString('latin1', 8, 24).trim() !== '/') throw new Error('no symbol table (the first member is not /)');
  const size = Number(buf.toString('latin1', 56, 66).trim());
  const body = buf.subarray(68, 68 + size);
  const n = body.readUInt32BE(0);
  return body.subarray(4 + 4 * n).toString('latin1').split('\0').slice(0, n);
}

export function pyconfig(text) {
  const out = new Map();
  for (const line of text.split('\n')) {
    let m = /^#define ([A-Z][A-Za-z0-9_]+) (.*)$/.exec(line);
    if (m) {
      out.set(m[1], /^-?\d+$/.test(m[2]) ? Number(m[2]) : m[2]);
      continue;
    }
    m = /^\/\* #undef ([A-Z][A-Za-z0-9_]+) \*\/$/.exec(line);
    if (m) out.set(m[1], 0);
  }
  return out;
}

export function sameConfigValue(header, sysconfig) {
  if (header === sysconfig) return true;
  return typeof header === 'string' && /^".*"$/.test(header) && header.slice(1, -1) === sysconfig;
}

const BUILD_TIME_VARS = String.raw`
import ast, json, sys
tree = ast.parse(open(sys.argv[1], encoding="utf-8").read())
print(json.dumps(next(ast.literal_eval(n.value) for n in tree.body if isinstance(n, ast.Assign) and getattr(n.targets[0], "id", "") == "build_time_vars")))
`;

function buildTimeVars(file) {
  return JSON.parse(sh('python3', ['-c', BUILD_TIME_VARS, file]));
}

function runtimeOf(version, given, work) {
  if (given) return { dir: unpack(given, join(work, 'given')), from: given };
  const peers = resolve(process.env.HOMESCOOP_CERT_PEERS || join(root, '.homescoop-out/peers'));
  const art = existsSync(peers) ? readdirSync(peers).find((n) => /^host-wasix-python-pr\d+$/.test(n)) : undefined;
  if (art && existsSync(join(peers, art, 'package.tgz'))) {
    const tgz = join(peers, art, 'package.tgz');
    const got = sha256(readFileSync(tgz));
    const line = join(peers, art, 'package.tgz.sha256');
    const want = existsSync(line) ? readFileSync(line, 'utf8').split(/\s/)[0] : null;
    if (want && want !== got) throw new Error(`${art}/package.tgz is ${got}, its package.tgz.sha256 says ${want}`);
    return { dir: unpack(tgz, join(work, 'peer')), from: `this run's ${art} (sha256 ${got})` };
  }
  const d = join(work, 'registry');
  mkdirSync(d, { recursive: true });
  const r = spawnSync('npm', ['pack', `${RUNTIME}@${version}`, '--silent'], { cwd: d, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${RUNTIME}@${version} is neither built in this run (no ${peers}/host-wasix-python-prN) nor on the registry: this package would ship without its python`);
  return { dir: unpack(join(d, r.stdout.trim().split('\n').pop()), d), from: `the registry's ${RUNTIME}@${version}` };
}

function main() {
  const args = process.argv.slice(2);
  let tarball = join(root, '.homescoop-out/package.tgz');
  let given = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--runtime') given = resolve(args[++i]);
    else tarball = resolve(args[i]);
  }
  const work = mkdtempSync(join(tmpdir(), 'wasix-python-dev-pair-'));
  const problems = [];
  const done = [];
  const check = (ok, message) => {
    if (!ok) problems.push(message);
    return ok;
  };
  try {
    const pkg = unpack(tarball, join(work, 'dev'));
    const m = json(join(pkg, 'package.json'));
    const id = `${m.name}@${m.version}`;
    check(m.name === DEV, `package.json name is ${m.name}, not ${DEV}`);
    const paired = json(join(root, 'packages/wasix-python/package/package.json')).version;
    check(m.version === paired, `${id}: packages/wasix-python is ${paired}; the two are one version, bump them together`);
    check(m.license === 'PSF-2.0', `${id}: license is ${m.license}, not PSF-2.0`);
    const upstream = String(m.homescoop?.upstream || '');
    const pyv = upstream.split('.').slice(0, 2).join('.');
    check(/^3\.\d+\.\d+$/.test(upstream), `${id}: homescoop.upstream is '${upstream}', not a CPython release`);
    const inc = `include/python${pyv}/`;
    const fixed = ['LICENSE', 'README.md', 'THIRD-PARTY-NOTICES.md', `lib/libpython${pyv}.a`, `lib/pkgconfig/python-${pyv}-embed.pc`, `lib/pkgconfig/python-${pyv}.pc`, 'package.json'];
    const have = files(pkg);
    const missing = [...fixed, `${inc}Python.h`, `${inc}pyconfig.h`, `${inc}patchlevel.h`].filter((f) => !have.includes(f));
    const extra = have.filter((f) => !fixed.includes(f) && !f.startsWith(inc));
    if (!check(missing.length === 0, `${id} lacks ${missing.join(', ')}`) || !check(extra.length === 0, `${id} has more than the build-only files: ${extra.join(', ')}`)) {
      throw new Error('the contents are wrong; nothing more to check');
    }
    done.push(`${have.length} files: ${have.filter((f) => f.startsWith(inc)).length} under ${inc}, lib/libpython${pyv}.a, two .pc`);

    const level = /^#define PY_VERSION\s+"([^"]+)"$/m.exec(readFileSync(join(pkg, inc, 'patchlevel.h'), 'utf8'))?.[1];
    check(level === upstream, `${inc}patchlevel.h PY_VERSION is ${level}, homescoop.upstream ${upstream}`);
    for (const pc of [`python-${pyv}.pc`, `python-${pyv}-embed.pc`]) {
      const text = readFileSync(join(pkg, 'lib/pkgconfig', pc), 'utf8');
      check(/^Version: (.*)$/m.exec(text)?.[1] === pyv, `lib/pkgconfig/${pc}: Version is not ${pyv}`);
      check(text.includes(`Cflags: -I\${includedir}/python${pyv}`), `lib/pkgconfig/${pc}: Cflags is not -I\${includedir}/python${pyv}`);
    }

    const syms = armap(readFileSync(join(pkg, `lib/libpython${pyv}.a`)));
    const foreign = syms.filter((s) => THIRD_PARTY.test(s));
    check(syms.includes('Py_Initialize') && syms.includes('PyInit_readline'), `lib/libpython${pyv}.a defines no Py_Initialize or PyInit_readline: not CPython's objects`);
    check(foreign.length === 0, `lib/libpython${pyv}.a defines symbols of libraries outside CPython (${foreign.slice(0, 12).join(', ')}): its licence is then not PSF-2.0 alone`);
    const license = readFileSync(join(pkg, 'LICENSE'), 'utf8');
    const notices = readFileSync(join(pkg, 'THIRD-PARTY-NOTICES.md'), 'utf8');
    check(license.includes('PYTHON SOFTWARE FOUNDATION LICENSE VERSION 2'), 'LICENSE is not CPython\'s');
    check(notices.includes(`## CPython ${upstream}: incorporated software (Doc/license.rst)`), `THIRD-PARTY-NOTICES.md has no CPython ${upstream} incorporated-software section`);
    if (syms.some((s) => s.startsWith('mi_'))) check(/^mimalloc$/m.test(notices) && notices.includes('Microsoft Corporation'), `lib/libpython${pyv}.a has mimalloc, but THIRD-PARTY-NOTICES.md lacks its licence`);
    done.push(`lib/libpython${pyv}.a defines ${syms.length} symbols, CPython's and mimalloc's, none of GNU Readline, OpenSSL, zlib, bzip2, xz, SQLite, libffi, expat, mpdecimal or HACL*; LICENSE is CPython's and THIRD-PARTY-NOTICES.md has CPython ${upstream}'s incorporated software, mimalloc's licence among it`);

    const rt = runtimeOf(m.version, given, work);
    const r = json(join(rt.dir, 'package.json'));
    const rid = `${r.name}@${r.version}`;
    check(r.name === RUNTIME && r.version === m.version, `${rt.from} is ${rid}, not ${RUNTIME}@${m.version}`);
    const left = ['include', `lib/libpython${pyv}.a`, 'lib/pkgconfig'].filter((p) => existsSync(join(rt.dir, p)));
    check(left.length === 0, `${rid} still ships ${left.join(', ')}, which are this package's`);
    const exports = new Set(WebAssembly.Module.exports(new WebAssembly.Module(readFileSync(join(rt.dir, 'bin/python.wasm')))).map((e) => e.name));
    const unexported = syms.filter((s) => !exports.has(s));
    check(unexported.length === 0, `${unexported.length} of lib/libpython${pyv}.a's ${syms.length} symbols are not exports of ${rid}'s bin/python.wasm (${unexported.slice(0, 8).join(', ')}): the archive is not that python's build`);
    const btv = buildTimeVars(join(rt.dir, `lib/python${pyv}/_sysconfigdata__wasi_wasm32-wasix.py`));
    const header = pyconfig(readFileSync(join(pkg, inc, 'pyconfig.h'), 'utf8'));
    const differ = [...header].filter(([k, v]) => !(k in btv) || !sameConfigValue(v, btv[k]));
    check(header.size > 100 && differ.length === 0, `${inc}pyconfig.h and ${rid}'s sysconfig build_time_vars differ in ${differ.length} of ${header.size} names (${differ.slice(0, 6).map(([k, v]) => `${k}: ${JSON.stringify(v)} vs ${JSON.stringify(btv[k])}`).join('; ')}): the headers are not that python's configure`);
    check(btv.VERSION === pyv && r.slicc?.python?.version === pyv, `${rid}: sysconfig VERSION ${btv.VERSION}, slicc.python.version ${r.slicc?.python?.version}, not ${pyv}`);
    done.push(`${rid} from ${rt.from} ships none of them; its bin/python.wasm exports all ${syms.length} archive symbols, and its sysconfig build_time_vars has the ${header.size} names of ${inc}pyconfig.h with the same values`);
    if (problems.length) throw new Error(`${problems.length} problems`);
    console.log(`wasix-python-dev pair: PASS ${id}: ${done.join('; ')}`);
  } catch (err) {
    console.error(`wasix-python-dev pair: FAIL ${problems.length ? problems.map((p) => `\n  - ${p}`).join('') : ''}${problems.length ? '' : ` ${err.message}`}`);
    if (!problems.length) console.error(err.stack);
    process.exitCode = 1;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
