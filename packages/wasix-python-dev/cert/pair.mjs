import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { licenseIds, parseLicense, sections } from '../../../scripts/browser-cert/notices.mjs';
import { peerDirs, peerTarball } from '../../../scripts/peer-tarball.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const DEV = '@ai-ecoverse/wasix-python-dev';
const RUNTIME = '@ai-ecoverse/wasix-python';
const THIRD_PARTY = /^(rl_|readline$|add_history$|history_|tgetent$|tgetstr$|tputs$|_nc_|SSL_|EVP_|OPENSSL_|CRYPTO_|inflate|deflate|crc32$|adler32$|BZ2_|lzma_|sqlite3_|ffi_|XML_|PyExpat_XML_|mpd_|Hacl_|_Py_LibHacl_|ZSTD_|kqueue|kevent|malloc$|free$|calloc$|realloc$|memcpy$|memmove$|memset$|strlen$|printf$|__wasi_|__wasilibc_|__cxa_|_Unwind_|_ZNSt|_ZSt|__gxx_)/;
export const INCORPORATED = [
  { name: 'mimalloc', license: 'MIT', objects: ['obmalloc.o'], symbol: 'mi_malloc', text: 'Microsoft Corporation, Daan Leijen' },
  { name: 'SipHash', license: 'MIT', objects: ['pyhash.o'], symbol: '_Py_KeyedHash', text: 'Marek Majkowski' },
  { name: 'Mersenne Twister', license: 'BSD-3-Clause', objects: ['_randommodule.o'], symbol: 'PyInit__random', text: 'Makoto Matsumoto and Takuji Nishimura' },
  { name: 'getaddrinfo and getnameinfo', license: 'BSD-3-Clause', objects: ['socketmodule.o'], symbol: 'fake_getaddrinfo', text: 'WIDE Project' },
  { name: 'cfuhash', license: 'BSD-3-Clause', objects: ['hashtable.o'], symbol: '_Py_hashtable_new', text: 'Don Owens' },
  { name: 'Global Unbounded Sequences', license: 'BSD-2-Clause', objects: ['qsbr.o'], symbol: '_Py_qsbr_poll', text: 'Jeffrey Roberson' },
  { name: 'strtod and dtoa', license: 'dtoa', objects: ['dtoa.o'], symbol: '_Py_dg_dtoa', text: 'The author of this software is David M. Gay' },
  { name: 'Unicode Character Database', license: 'Unicode-3.0', objects: ['unicodedata.o', 'unicodectype.o'], symbol: 'PyInit_unicodedata', text: 'UNICODE LICENSE V3' },
];
export const LINKED = [/^OpenSSL /, /^zlib /, /^bzip2 /, /^xz /, /^SQLite /, /^GNU Readline /, /^ncurses /, /^libffi /, /^wasix-libc /, /^libc\+\+, libc\+\+abi, libunwind /];

const json = (f) => JSON.parse(readFileSync(f, 'utf8'));
const sha256 = (b) => createHash('sha256').update(b).digest('hex');
const norm = (t) => String(t).replace(/\s+/g, ' ').trim();
const BUILD_PATHS = ['/tmp/homescoop', '/home/runner/', root];
const EMBED = '#include <Python.h>\n\nint main(void)\n{\n\tPy_Initialize();\n\treturn Py_FinalizeEx() < 0;\n}\n';

function toolchain(dest) {
  const build = readFileSync(join(root, 'packages/wasix-python/build.sh'), 'utf8');
  const pin = (k) => new RegExp(`^export HOMESCOOP_WASIX_SYSROOT_${k}=(\\S+)$`, 'm').exec(build)?.[1];
  const sysroot = { HOMESCOOP_WASIX_SYSROOT_VERSION: pin('VERSION'), HOMESCOOP_WASIX_SYSROOT_SHA: pin('SHA') };
  if (!sysroot.HOMESCOOP_WASIX_SYSROOT_VERSION || !sysroot.HOMESCOOP_WASIX_SYSROOT_SHA) throw new Error('packages/wasix-python/build.sh pins no wasix-sysroot');
  const out = {};
  for (const line of sh('bash', [join(root, 'scripts/install-wasixcc.sh'), dest], { env: { ...process.env, ...sysroot } }).split('\n')) {
    const m = /^export ([A-Z_]+)=(.*)$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/\$PATH$/, process.env.PATH);
  }
  return { env: out, sysroot: sysroot.HOMESCOOP_WASIX_SYSROOT_VERSION };
}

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

export function members(buf) {
  const out = [];
  let longNames = '';
  let p = 8;
  while (p + 60 <= buf.length) {
    const raw = buf.toString('latin1', p, p + 16).trimEnd();
    const size = Number(buf.toString('latin1', p + 48, p + 58).trim());
    const body = p + 60;
    if (raw === '//') longNames = buf.toString('latin1', body, body + size);
    else if (raw !== '/' && raw !== '/SYM64/') {
      const name = /^\/\d+$/.test(raw) ? longNames.slice(Number(raw.slice(1)), longNames.indexOf('\n', Number(raw.slice(1)))) : raw;
      out.push(name.replace(/\/$/, ''));
    }
    p = body + size + (size % 2);
  }
  return out;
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
import ast, json, sys, zipfile
text = zipfile.ZipFile(sys.argv[1]).read(sys.argv[2]).decode("utf-8") if len(sys.argv) > 2 else open(sys.argv[1], encoding="utf-8").read()
tree = ast.parse(text)
print(json.dumps(next(ast.literal_eval(n.value) for n in tree.body if isinstance(n, ast.Assign) and getattr(n.targets[0], "id", "") == "build_time_vars")))
`;

function buildTimeVars(...where) {
  return JSON.parse(sh('python3', ['-c', BUILD_TIME_VARS, ...where]));
}

function runtimeOf(version, given, work) {
  if (given) return { dir: unpack(given, join(work, 'given')), from: given };
  const found = peerTarball('wasix-python');
  if (!found.startsWith('@')) {
    return { dir: unpack(found, join(work, 'peer')), from: `this run's ${found} (sha256 ${sha256(readFileSync(found))})` };
  }
  const d = join(work, 'registry');
  mkdirSync(d, { recursive: true });
  const r = spawnSync('npm', ['pack', found, '--silent'], { cwd: d, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${RUNTIME}@${version} is neither built in this run (no host-wasix-python-prN artifact in ${peerDirs().join(', ')}) nor on the registry: this package would ship without its python`);
  return { dir: unpack(join(d, r.stdout.trim().split('\n').pop()), d), from: `the registry's ${found}` };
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
      check(/^prefix=\$\{pcfiledir\}\/\.\.\/\.\.$/m.test(text), `lib/pkgconfig/${pc}: prefix is '${/^prefix=(.*)$/m.exec(text)?.[1]}', not \${pcfiledir}/../.., so the flags don't follow the package where a consumer unpacks it`);
    }
    const leaks = [];
    for (const f of have) {
      const bytes = readFileSync(join(pkg, f));
      for (const p of BUILD_PATHS) if (bytes.includes(p)) leaks.push(`${f} (${p})`);
    }
    check(leaks.length === 0, `${id} names a build-machine path: ${leaks.join(', ')}`);
    const libdir = join(pkg, 'lib');
    const pcEnv = { ...process.env, PKG_CONFIG_LIBDIR: join(libdir, 'pkgconfig'), PKG_CONFIG_PATH: '', PKG_CONFIG_SYSROOT_DIR: '' };
    const pkgConfig = (...a) => sh('pkg-config', a, { env: pcEnv }).trim().split(/\s+/).filter(Boolean);
    const shown = (flags) => flags.join(' ').replaceAll(pkg, '<package>');
    const outside = (flags) => flags.filter((f) => !(/^-l[\w.+-]+$/.test(f) || (f.startsWith('-L') && resolve(f.slice(2)) === libdir)));
    const libs = {};
    for (const name of [`python-${pyv}`, `python-${pyv}-embed`]) {
      for (const mode of [['--libs'], ['--static', '--libs']]) {
        const flags = pkgConfig(...mode, name);
        libs[`${mode.join(' ')} ${name}`] = flags;
        check(flags.length > 0 && resolve(flags[0].slice(2)) === libdir && outside(flags).length === 0, `pkg-config ${mode.join(' ')} ${name} gives '${shown(flags)}': want -L\${libdir}, the package's lib/, and -l flags only`);
      }
    }
    check(JSON.stringify(libs[`--libs python-${pyv}-embed`]?.slice(1)) === JSON.stringify([`-lpython${pyv}`]), `pkg-config --libs python-${pyv}-embed gives '${shown(libs[`--libs python-${pyv}-embed`] || [])}', not -L\${libdir} -lpython${pyv}`);
    const cflags = pkgConfig('--cflags', `python-${pyv}-embed`);
    check(cflags.length === 1 && resolve(cflags[0].slice(2)) === join(pkg, inc).replace(/\/$/, ''), `pkg-config --cflags python-${pyv}-embed gives '${shown(cflags)}', not -I\${includedir}/python${pyv}`);
    const tc = toolchain(join(work, 'wasixcc'));
    const env = { ...process.env, ...tc.env, WASIXCC_PIC: 'yes', WASIXCC_WASM_EXCEPTIONS: 'legacy', WASIXCC_RUN_WASM_OPT: 'no' };
    const probe = join(work, 'embed.c');
    writeFileSync(probe, EMBED);
    const built = spawnSync('wasixcc', ['-c', probe, ...cflags, '-o', join(work, 'embed.o')], { encoding: 'utf8', env });
    const object = existsSync(join(work, 'embed.o')) ? readFileSync(join(work, 'embed.o')).subarray(0, 4).toString('latin1') : '';
    check(built.status === 0 && object === '\0asm', `wasixcc -c of a file that includes Python.h, with pkg-config --cflags python-${pyv}-embed only, fails (rc ${built.status}): ${(built.stderr || '').split('\n').filter((l) => /\berror\b/.test(l)).slice(0, 3).join(' | ').slice(0, 600)}`);
    done.push(`both .pc are relative to \${pcfiledir} and no file names a build-machine path; pkg-config gives ${Object.entries(libs).map(([k, v]) => `${k}: ${shown(v)}`).join('; ')}; wasixcc on wasix-sysroot ${tc.sysroot} compiles a file that includes Python.h with --cflags ${shown(cflags)} alone`);

    const archive = readFileSync(join(pkg, `lib/libpython${pyv}.a`));
    const syms = armap(archive);
    const objs = new Set(members(archive));
    const foreign = syms.filter((s) => THIRD_PARTY.test(s));
    check(syms.includes('Py_Initialize') && syms.includes('PyInit_readline'), `lib/libpython${pyv}.a defines no Py_Initialize or PyInit_readline: not CPython's objects`);
    check(foreign.length === 0, `lib/libpython${pyv}.a defines symbols of libraries outside CPython's tree (${foreign.slice(0, 12).join(', ')}): their notices and licences are then this package's too`);
    const license = readFileSync(join(pkg, 'LICENSE'), 'utf8');
    const notices = readFileSync(join(pkg, 'THIRD-PARTY-NOTICES.md'), 'utf8');
    const heading = `CPython ${upstream}: incorporated software (Doc/license.rst)`;
    const devCpython = sections(notices).filter((x) => x.heading === heading);
    check(license.includes('PYTHON SOFTWARE FOUNDATION LICENSE VERSION 2'), 'LICENSE is not CPython\'s');
    check(devCpython.length === 1, `THIRD-PARTY-NOTICES.md has ${devCpython.length} '## ${heading}' sections, not one`);
    const body = norm(devCpython[0]?.body || '');
    const present = INCORPORATED.filter((c) => c.objects.every((o) => objs.has(o)) && syms.includes(c.symbol));
    for (const c of present) {
      check(body.includes(norm(c.text)), `lib/libpython${pyv}.a has ${c.name} (${c.objects.join(', ')}), but the CPython section of THIRD-PARTY-NOTICES.md lacks its licence ('${c.text}')`);
      check(notices.split('\n').some((l) => l.startsWith('- ') && l.includes(c.name) && l.includes(`(${c.license})`) && c.objects.every((o) => l.includes(o))), `THIRD-PARTY-NOTICES.md has no '- ' line naming ${c.name}, its licence (${c.license}) and ${c.objects.join(', ')}`);
    }
    let ids = [];
    try {
      ids = [...new Set(licenseIds(parseLicense(String(m.license || ''))))].sort();
    } catch (err) {
      check(false, `license '${m.license}': ${err.message}`);
    }
    const want = [...new Set(['PSF-2.0', ...present.map((c) => c.license)])].sort();
    check(JSON.stringify(ids) === JSON.stringify(want) && !/\bOR\b/.test(m.license), `license is '${m.license}', but the files hold ${want.join(' AND ')} (CPython, and ${present.map((c) => `${c.name} ${c.license}`).join(', ')})`);
    done.push(`lib/libpython${pyv}.a defines ${syms.length} symbols in ${objs.size} objects, none of GNU Readline, ncurses, OpenSSL, zlib, bzip2, xz, SQLite, libffi, expat, libmpdec, HACL*, zstd, wasix-libc or the C++ runtime; it has ${present.map((c) => c.name).join(', ')}, whose licence texts are in THIRD-PARTY-NOTICES.md's CPython section, and the licence is ${m.license}; LICENSE is CPython's`);

    const rt = runtimeOf(m.version, given, work);
    const r = json(join(rt.dir, 'package.json'));
    const rid = `${r.name}@${r.version}`;
    check(r.name === RUNTIME && r.version === m.version, `${rt.from} is ${rid}, not ${RUNTIME}@${m.version}`);
    const left = ['include', `lib/libpython${pyv}.a`, 'lib/pkgconfig'].filter((p) => existsSync(join(rt.dir, p)));
    check(left.length === 0, `${rid} still ships ${left.join(', ')}, which are this package's`);
    const exports = new Set(WebAssembly.Module.exports(new WebAssembly.Module(readFileSync(join(rt.dir, 'bin/python.wasm')))).map((e) => e.name));
    const unexported = syms.filter((s) => !exports.has(s));
    check(unexported.length === 0, `${unexported.length} of lib/libpython${pyv}.a's ${syms.length} symbols are not exports of ${rid}'s bin/python.wasm (${unexported.slice(0, 8).join(', ')}): the archive is not that python's build`);
    const record = '_sysconfigdata__wasi_wasm32-wasix.py';
    const stdlibZip = join(rt.dir, `lib/python${pyv.replace('.', '')}.zip`);
    const btv = existsSync(stdlibZip) ? buildTimeVars(stdlibZip, record) : buildTimeVars(join(rt.dir, `lib/python${pyv}`, record));
    const header = pyconfig(readFileSync(join(pkg, inc, 'pyconfig.h'), 'utf8'));
    const differ = [...header].filter(([k, v]) => !(k in btv) || !sameConfigValue(v, btv[k]));
    check(header.size > 100 && differ.length === 0, `${inc}pyconfig.h and ${rid}'s sysconfig build_time_vars differ in ${differ.length} of ${header.size} names (${differ.slice(0, 6).map(([k, v]) => `${k}: ${JSON.stringify(v)} vs ${JSON.stringify(btv[k])}`).join('; ')}): the headers are not that python's configure`);
    check(btv.VERSION === pyv && r.slicc?.python?.version === pyv, `${rid}: sysconfig VERSION ${btv.VERSION}, slicc.python.version ${r.slicc?.python?.version}, not ${pyv}`);
    const rtNotices = readFileSync(join(rt.dir, 'THIRD-PARTY-NOTICES.md'), 'utf8');
    const rtSections = sections(rtNotices);
    const rtCpython = rtSections.filter((x) => x.heading === heading);
    check(rtCpython.length === 1 && rtCpython[0].body === devCpython[0]?.body, `${rid}'s THIRD-PARTY-NOTICES.md '## ${heading}' section is not this package's byte for byte`);
    const other = rtSections.filter((x) => x.heading !== heading && !LINKED.some((re) => re.test(x.heading))).map((x) => x.heading);
    check(other.length === 0, `${rid}'s notices have sections for code this check doesn't place outside lib/libpython${pyv}.a: ${other.join('; ')}`);
    done.push(`${rid} from ${rt.from} ships none of them; its bin/python.wasm exports all ${syms.length} archive symbols, its sysconfig build_time_vars has the ${header.size} names of ${inc}pyconfig.h with the same values, and its notices have the same CPython section, the rest (${rtSections.length - 1} sections) for libraries python.wasm links from their own archives`);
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
