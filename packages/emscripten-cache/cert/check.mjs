import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync, copyFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const args = process.argv.slice(2);
const arg = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
const tarballArg = arg('--tarball');
const expect = arg('--expect') ?? 'current';
if (!tarballArg || !['current', 'old', 'negative'].includes(expect)) {
  console.error('usage: check.mjs --tarball <emscripten-cache package.tgz | npm spec> [--member-order] [--expect current|old|negative]');
  process.exit(2);
}
const strict = args.includes('--member-order') || expect !== 'current';
const sh = (cmd, argv, o = {}) => execFileSync(cmd, argv, { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26, ...o }).toString();
const work = mkdtempSync(join(tmpdir(), 'emscripten-cache-cert-'));
const treeCache = process.env.HOMESCOOP_EM_TREE_CACHE || (existsSync(join(root, '.homescoop-out')) ? join(root, '.homescoop-out', 'em-tree') : join(work, 'tree'));
const MUSL_TEMPLATES = new Set(['/tmp/tmpfile_XXXXXX', '/tmp/tmpnam_XXXXXX']);
const NOTICES = [['## musl', 'Rich Felker'], ['## LLVM libcxx', 'LLVM Exceptions'], ['## LLVM libcxxabi', 'LLVM Exceptions'], ['## LLVM libunwind', 'LLVM Exceptions'], ['## LLVM compiler-rt', 'LLVM Exceptions'], ['## LLVM llvm-libc', 'LLVM Exceptions'], ['## dlmalloc', 'public domain'], ['## Emscripten', 'Emscripten authors']];
const component = (p) => {
  if (/^libc\/musl(?:\/|$)/.test(p)) return 'musl';
  if (/^llvm-libc(?:\/|$)/.test(p)) return 'LLVM llvm-libc';
  if (/^libcxx(?:\/|$)/.test(p)) return 'LLVM libcxx';
  if (/^libcxxabi(?:\/|$)/.test(p)) return 'LLVM libcxxabi';
  if (/^libunwind(?:\/|$)/.test(p)) return 'LLVM libunwind';
  if (/^compiler-rt\/(?:lib|include)(?:\/|$)/.test(p)) return 'LLVM compiler-rt';
  if (p === 'compiler-rt') return null;
  if (/^dlmalloc\.c$/.test(p)) return 'dlmalloc';
  return 'Emscripten';
};
const sections = (text) =>
  text.split(/^## /m).slice(1).map((s) => {
    const nl = s.indexOf('\n');
    return { heading: nl < 0 ? s : s.slice(0, nl), body: nl < 0 ? '' : s.slice(nl + 1) };
  });
const under = (heading, name) => heading === name || heading.startsWith(`${name} `);
const arMember = (name, body) => {
  const b = Buffer.from(body, 'latin1');
  const head = `${`${name}/`.padEnd(16)}${'0'.padEnd(12)}${'0'.padEnd(6)}${'0'.padEnd(6)}${'644'.padEnd(8)}${String(b.length).padEnd(10)}\`\n`;
  return Buffer.concat([Buffer.from(head, 'latin1'), b, b.length & 1 ? Buffer.from('\n') : Buffer.alloc(0)]);
};
let code = 1;
try {
  let tgz = resolve(tarballArg);
  if (!statSync(tgz, { throwIfNoEntry: false })) tgz = join(work, sh('npm', ['pack', '--silent', '--pack-destination', work, tarballArg]).trim().split('\n').pop());
  sh('tar', ['xzf', tgz, '-C', work]);
  const pkg = join(work, 'package');
  const manifest = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8'));
  console.log(`== ${manifest.name}@${manifest.version}${expect === 'current' ? '' : ` (--expect ${expect})`}`);
  const libdir = join(pkg, 'sysroot/lib/wasm32-emscripten');
  const want = readFileSync(join(root, 'packages/emscripten-cache/libs.txt'), 'utf8').split('\n').filter(Boolean);
  const file = (l) => (/^crt1/.test(l) ? `${l}.o` : `${l}.a`);
  const files = want.map(file);
  const libFiles = [...files, ...files.map((f) => `pic/${f}`)];
  const family = (l) => l.split('-')[0];
  const noticesFile = join(pkg, 'THIRD-PARTY-NOTICES.md');
  const readNotices = () => (existsSync(noticesFile) ? readFileSync(noticesFile, 'utf8') : '');

  const rows = {
    present: () => {
      const missing = want.filter((l) => !existsSync(join(libdir, file(l))));
      assert.deepEqual(missing, [], `libraries in libs.txt missing from sysroot/lib/wasm32-emscripten: ${missing.join(' ')}`);
      for (const l of want.filter((x) => !/^crt1/.test(x))) {
        const head = readFileSync(join(libdir, `${l}.a`)).subarray(0, 8).toString('latin1');
        assert.equal(head, '!<arch>\n', `${l}.a is an archive`);
      }
      const picMissing = want.filter((l) => !existsSync(join(libdir, 'pic', file(l))));
      assert.deepEqual(picMissing, [], `libraries in libs.txt missing from sysroot/lib/wasm32-emscripten/pic, so a -sMAIN_MODULE link against this read-only sysroot tries to build them (homescoop#1699): ${picMissing.join(' ')}`);
      for (const l of want.filter((x) => !/^crt1/.test(x))) {
        const head = readFileSync(join(libdir, 'pic', `${l}.a`)).subarray(0, 8).toString('latin1');
        assert.equal(head, '!<arch>\n', `pic/${l}.a is an archive`);
      }
      console.log(`== the same ${want.length} libraries in sysroot/lib/wasm32-emscripten/pic`);
      const alltypes = readFileSync(join(pkg, 'sysroot/include/bits/alltypes.h'), 'utf8');
      assert.match(alltypes, /typedef struct __sigset_t \{ unsigned long __bits\[128\/sizeof\(long\)\]; \} sigset_t;/, 'the 128-byte musl sigset_t (patch 0007)');
      assert.ok(existsSync(join(pkg, 'stamps/sysroot_install.stamp')), 'stamps/sysroot_install.stamp');
      assert.equal(readFileSync(join(pkg, 'EMSCRIPTEN_VERSION'), 'utf8').trim(), '6.0.9-git');
      console.log(`== ${want.length} libraries, 128-byte sigset_t, stamp and version`);
    },
    buildPath: () => {
      const leaks = libFiles.flatMap((l) => {
        const hit = [...readFileSync(join(libdir, l), 'latin1').matchAll(/\/(?:home|Users|__w|private\/var|var\/folders|tmp)\/[\x21-\x7e]{0,80}/g)].map((m) => m[0]).find((s) => !MUSL_TEMPLATES.has(s));
        return hit ? [`${l}: ${hit}`] : [];
      });
      assert.deepEqual(leaks, [], `libraries name a build path in their DWARF (/home/, /Users/, /__w/, /private/var/, /var/folders/, or a /tmp/ path other than musl's /tmp/tmpfile_XXXXXX and /tmp/tmpnam_XXXXXX templates; patch 0011 maps the cache and the llvm root, homescoop#1027): ${leaks.slice(0, 3).join(' | ')}`);
      console.log('== no library names a build path (no /home/, /Users/, /__w/, /private/var/, /var/folders/, and no /tmp/ but musl\'s tmpfile/tmpnam templates)');
    },
    notices: (text = readNotices()) => {
      const secs = sections(text);
      const missing = NOTICES.filter(([h, t]) => !secs.some((s) => under(s.heading, h.slice(3)) && s.body.includes(t))).map(([h]) => h.slice(3));
      assert.deepEqual(missing, [], `THIRD-PARTY-NOTICES.md lacks: ${missing.join(', ')} (homescoop#1030, #1869)`);
      assert.ok(manifest.files.includes('THIRD-PARTY-NOTICES.md'), 'package.json files ships THIRD-PARTY-NOTICES.md');
      console.log('== THIRD-PARTY-NOTICES.md: musl, LLVM libc++/libc++abi/libunwind/compiler-rt/llvm-libc, dlmalloc, Emscripten, each with its licence');
    },
    families: (text = readNotices()) => {
      const uses = new Map(NOTICES.map(([h]) => [h.slice(3), new Set()]));
      for (const l of want) {
        for (const f of [file(l), `pic/${file(l)}`]) {
          for (const m of readFileSync(join(libdir, f), 'latin1').matchAll(/system\/lib\/([\x21-\x7e]+)/g)) {
            const c = component(m[1].replace(/:\d+(?::\d+)?\)?>?$/, ''));
            if (c) uses.get(c).add(family(l));
          }
        }
      }
      const secs = sections(text);
      const wrong = [];
      for (const [c, fams] of uses) {
        const s = secs.find((x) => under(x.heading, c));
        const named = new Set((s?.heading.match(/\(([^;()]*);/)?.[1] ?? '').split(',').map((x) => family(x.trim().replace(/\*?\.[ao]$|\*$/, ''))).filter(Boolean));
        const lacks = [...fams].filter((f) => !named.has(f)).sort();
        const extra = [...named].filter((f) => !fams.has(f)).sort();
        if (lacks.length || extra.length) wrong.push(`${c}: ${[lacks.length ? `lacks ${lacks.join(', ')}` : '', extra.length ? `names ${extra.join(', ')}, whose archives have none of its sources` : ''].filter(Boolean).join('; ')}`);
      }
      const unnamed = [...new Set(want.map(family))].filter((f) => ![...uses.values()].some((fams) => fams.has(f)));
      assert.deepEqual(unnamed, [], `libs.txt families whose archives name no system/lib source: ${unnamed.join(', ')}`);
      assert.deepEqual(wrong, [], `THIRD-PARTY-NOTICES.md headings do not name the archive families compiled from their sources (the system/lib paths in each archive's DWARF; homescoop#1869): ${wrong.join(' | ')}`);
      console.log(`== every libs.txt family (${[...new Set(want.map(family))].length}) is named under the heading of each licence its sources carry, and no heading names a family without them`);
    },
    members: () => {
      const members = (buf) => {
        const out = [];
        let names = '';
        for (let p = 8; p + 60 <= buf.length; ) {
          const raw = buf.toString('latin1', p, p + 16).trimEnd();
          const size = Number(buf.toString('latin1', p + 48, p + 58).trim());
          if (raw === '//') names = buf.toString('latin1', p + 60, p + 60 + size);
          else if (raw !== '/' && raw !== '/SYM64/') {
            const n = raw.startsWith('/') ? names.slice(Number(raw.slice(1))).split('/\n')[0] : raw.replace(/\/$/, '');
            out.push(n);
          }
          p += 60 + size + (size & 1);
        }
        return out;
      };
      for (const lib of ['libc.a', 'libc-debug.a']) {
        const names = members(readFileSync(join(libdir, lib)));
        const exits = names.filter((n) => /^_exit(__\d+)?\.o$/i.test(n));
        assert.deepEqual(exits, ['_Exit.o', '_exit__1.o'], `${lib}: the _Exit/_exit members are ${exits.join(', ')}, not the name-ordered _Exit.o, _exit__1.o (homescoop#1328)`);
      }
      console.log('== libc.a and libc-debug.a name _Exit.o and _exit__1.o (musl walked in name order)');
    },
  };
  const pass = (id) => rows[id]();
  const fails = (id, f, re) => {
    let err;
    try {
      f();
    } catch (e) {
      err = e;
    }
    assert.ok(err, `${id}: the row passes on the broken fixture, so it no longer tests it`);
    const msg = `${err.message}${err.stderr ? `\n${err.stderr}` : ''}`;
    assert.match(msg, re, `${id} fails, but not as expected: ${msg.slice(0, 600)}`);
    console.log(`   negative ${id}: ${msg.split('\n').filter(Boolean)[0].slice(0, 600)}`);
  };

  if (expect === 'old') {
    for (const id of ['present', 'buildPath', 'notices', 'members']) pass(id);
    fails('families', () => rows.families(), /headings do not name the archive families[^]*musl: lacks libsockets, libstandalonewasm, libstubs \|[^]*LLVM llvm-libc: lacks libc\+\+; names libc, whose archives have none of its sources/);
    console.log(`PASS old: ${manifest.name}@${manifest.version}'s THIRD-PARTY-NOTICES.md headings do not name every archive family under the licence its sources carry`);
    code = 0;
  } else {
    pass('present');
    pass('buildPath');
    if (strict) {
      pass('notices');
      pass('families');
      pass('members');
    }
  }

  const tree = () => {
    const out = sh('bash', [join(root, 'scripts/emscripten-tree.sh'), treeCache], { stdio: ['ignore', 'pipe', 'inherit'] });
    const ex = Object.fromEntries(out.trim().split('\n').map((l) => l.replace(/^export /, '').split('=')).map(([k, ...v]) => [k, v.join('=').replace(/^'(.*)'$/, '$1')]));
    const t = { EM: ex.EMSCRIPTEN_TREE, LLVM: ex.EMSDK_RELEASE_LLVM, BINARYEN: ex.EMSDK_RELEASE_BINARYEN };
    const cache = join(work, 'cache');
    mkdirSync(cache);
    symlinkSync(join(pkg, 'sysroot'), join(cache, 'sysroot'));
    copyFileSync(join(pkg, 'stamps/sysroot_install.stamp'), join(cache, 'sysroot_install.stamp'));
    const cfg = join(work, 'config.py');
    writeFileSync(cfg, `LLVM_ROOT = ${JSON.stringify(t.LLVM)}\nBINARYEN_ROOT = ${JSON.stringify(t.BINARYEN)}\nNODE_JS = ${JSON.stringify(process.execPath)}\nCACHE = ${JSON.stringify(cache)}\nFROZEN_CACHE = True\n`);
    const env = { ...process.env, EM_CONFIG: cfg, SLICC_EMCC_PLAIN: '1' };
    const run = join(work, 'run');
    mkdirSync(run);
    return { t, env, run };
  };
  const EXITS = [
    ['_Exit(3)', 'exit3.c', '#include <stdio.h>\n#include <stdlib.h>\nint main(void){ printf("_Exit %d\\n", 3); fflush(stdout); _Exit(3); }\n', 3, '_Exit 3\n'],
    ['_exit(4)', 'exit4.c', '#include <stdio.h>\n#include <unistd.h>\nint main(void){ printf("_exit %d\\n", 4); fflush(stdout); _exit(4); }\n', 4, '_exit 4\n'],
  ];
  const OPTS = [['-O0', '-g'], ['-O2']];
  const exitRow = ({ t, env, run }, [what, src, , status, stdout], opt) => {
    const out = `${src.replace(/\.c$/, '')}${opt.join('')}.js`;
    sh('python3', [join(t.EM, 'emcc.py'), ...opt, src, '-o', out], { cwd: run, env });
    const r = spawnSync(process.execPath, [out], { cwd: run, encoding: 'utf8' });
    assert.equal(r.stdout, stdout, `${what} at ${opt.join(' ')} prints ${JSON.stringify(stdout)} before it exits`);
    assert.equal(r.status, status, `${what} at ${opt.join(' ')} (libc${opt[0] === '-O0' ? '-debug' : ''}.a's _Exit.o/_exit__1.o) exits ${status}, got ${r.status}`);
  };

  if (expect === 'negative') {
    const libGL = join(libdir, 'libGL.a');
    const picLibc = join(libdir, 'pic/libc.a');
    appendFileSync(libGL, arMember('leak.o', '/tmp/homescoop-work/emscripten-cache-tree/cache/sysroot/include/GL/gl.h\0'));
    appendFileSync(picLibc, arMember('leak.o', '/tmp/homescoop-rebuild-work/emscripten-cache-tree/cache/sysroot/include/stdio.h\0'));
    fails('buildPath, /tmp/homescoop-work and /tmp/homescoop-rebuild-work planted in libGL.a and pic/libc.a', () => rows.buildPath(), /libGL\.a: \/tmp\/homescoop-work\/emscripten-cache-tree\/cache\/sysroot\/include\/GL\/gl\.h \| pic\/libc\.a: \/tmp\/homescoop-rebuild-work\//);
    const text = readNotices();
    const noLibc = text.replace(/^## LLVM llvm-libc [^]*?(?=^## )/m, '');
    assert.notEqual(noLibc, text, 'the fixture drops the ## LLVM llvm-libc section');
    fails('notices, the ## LLVM llvm-libc section dropped', () => rows.notices(noLibc), /THIRD-PARTY-NOTICES\.md lacks: LLVM llvm-libc \(/);
    const noSockets = text.replace(/^(## musl \([^;\n]*?)libsockets, /m, '$1');
    assert.notEqual(noSockets, text, 'the fixture drops libsockets from the ## musl heading');
    fails('families, libsockets dropped from the ## musl heading', () => rows.families(noSockets), /musl: lacks libsockets(?!,)/);
    const crossed = text.replace(/^(## LLVM llvm-libc \()libc\+\+;/m, '$1libc;');
    assert.notEqual(crossed, text, 'the fixture names libc instead of libc++ under ## LLVM llvm-libc');
    fails('families, libc in place of libc++ under ## LLVM llvm-libc (6.0.9-7\'s heading)', () => rows.families(crossed), /LLVM llvm-libc: lacks libc\+\+; names libc, whose archives have none of its sources/);
    const em = tree();
    for (const [, src, body] of EXITS) writeFileSync(join(em.run, src), body);
    writeFileSync(join(em.run, 'bad_Exit.c'), '#include <stdlib.h>\n#include <wasi/api.h>\n_Noreturn void _Exit(int ec) { (void)ec; __wasi_proc_exit(0); }\n');
    mkdirSync(join(em.run, 'bad'));
    sh('python3', [join(em.t.EM, 'emcc.py'), '-O2', '-c', 'bad_Exit.c', '-o', join(em.run, 'bad/_Exit.o')], { cwd: em.run, env: em.env });
    for (const [lib, broken, intact] of [['libc-debug.a', OPTS[0], OPTS[1]], ['libc.a', OPTS[1], null]]) {
      sh('python3', [join(em.t.EM, 'emar.py'), 'r', join(libdir, lib), join(em.run, 'bad/_Exit.o')], { cwd: em.run, env: em.env });
      for (const x of EXITS) {
        fails(`exit, ${x[0]} at ${broken.join(' ')} with ${lib}'s _Exit.o replaced by one that exits 0`, () => exitRow(em, x, broken), new RegExp(`${x[0].replace(/[()]/g, '\\$&')} at ${broken.join(' ')} \\(libc[-a-z]*\\.a's _Exit\\.o/_exit__1\\.o\\) exits ${x[3]}, got 0`));
        if (intact) exitRow(em, x, intact);
      }
      if (intact) console.log(`   ${intact.join(' ')} still exits 3 and 4 with only ${lib} broken: it links libc.a`);
    }
    console.log(`PASS negative: the build-path, notices, families and _Exit/_exit rows each fail on their deliberately broken fixture of ${manifest.name}@${manifest.version}`);
    code = 0;
  } else if (expect === 'current') {
    const em = tree();
    const { t, env, run } = em;
    writeFileSync(join(run, 'hello.c'), '#include <stdio.h>\n#include <string.h>\n#include <signal.h>\nint main(void){ sigset_t s; sigemptyset(&s); printf("hello %d %zu\\n", 6*7, sizeof(struct sigaction)); return strcmp("a","a"); }\n');
    writeFileSync(join(run, 'eh.cpp'), '#include <cstdio>\n#include <stdexcept>\n#include <string>\n#include <vector>\nint main(){ std::vector<std::string> v{"x","y"}; try { throw std::runtime_error("boom " + v[1]); } catch (const std::exception &e) { std::printf("caught %s\\n", e.what()); } return 0; }\n');
    sh('python3', [join(t.EM, 'emcc.py'), '-O2', 'hello.c', '-o', 'hello.js'], { cwd: run, env });
    assert.equal(sh(process.execPath, ['hello.js'], { cwd: run }), 'hello 42 140\n', 'C links against the frozen sysroot; struct sigaction is 140 bytes');
    for (const [, src, body] of EXITS) writeFileSync(join(run, src), body);
    for (const x of EXITS) for (const opt of OPTS) exitRow(em, x, opt);
    console.log('== _Exit(3) and _exit(4) programs link at -O0 -g (libc-debug.a) and -O2 (libc.a), print, and exit 3 and 4');
    writeFileSync(join(run, 'newer.c'), '#define _GNU_SOURCE\n#include <poll.h>\n#include <sys/epoll.h>\n#include <stdio.h>\nint main(void){ int e = epoll_create1(0); struct timespec ts = {0, 0}; int p = ppoll(0, 0, &ts, 0); printf("epoll %d ppoll %d\\n", e >= 0 || e == -1, p); return 0; }\n');
    let linked = true;
    try {
      sh('python3', [join(t.EM, 'emcc.py'), '-O2', 'newer.c', '-o', 'newer.js'], { cwd: run, env });
    } catch (e) {
      linked = false;
      console.log(`   newer.c: ${`${e.stderr}`.split('\n').filter((l) => /undefined symbol/.test(l)).join(' | ')}`);
    }
    assert.ok(linked, 'libc.a has what the 6.0.9 headers declare: epoll_create1 and ppoll link (the libraries and the headers come from one emscripten tree)');
    sh(process.execPath, ['newer.js'], { cwd: run });
    sh('python3', [join(t.EM, 'em++.py'), '-O2', '-fwasm-exceptions', 'eh.cpp', '-o', 'eh.js'], { cwd: run, env });
    assert.equal(sh(process.execPath, ['eh.js'], { cwd: run }), 'caught boom y\n', 'C++ with wasm exceptions (libc++/libc++abi/libunwind -wasmexcept)');
    sh('python3', [join(t.EM, 'em++.py'), '-O2', '-fexceptions', 'eh.cpp', '-o', 'eh2.js'], { cwd: run, env });
    assert.equal(sh(process.execPath, ['eh2.js'], { cwd: run }), 'caught boom y\n', 'C++ with JS exceptions (-legacyexcept)');
    sh('chmod', ['-R', 'a-w', join(pkg, 'sysroot')]);
    writeFileSync(join(run, 'side.c'), 'int side_answer(void) { return 42; }\n');
    writeFileSync(join(run, 'dl.c'), '#include <dlfcn.h>\n#include <stdio.h>\nint main(void) {\n  void *h = dlopen("/side.wasm", RTLD_NOW);\n  if (!h) { printf("dlopen %s\\n", dlerror()); return 1; }\n  int (*f)(void) = (int (*)(void))dlsym(h, "side_answer");\n  printf("side %d\\n", f ? f() : -1);\n  return 0;\n}\n');
    const mainModule = (what, tool, argv, out, wantOut) => {
      try {
        sh('python3', [join(t.EM, tool), ...argv, '-o', out], { cwd: run, env });
      } catch (e) {
        throw new Error(`${what} does not link against the read-only frozen sysroot (homescoop#1699): ${`${e.stderr}`.split('\n').filter((l) => /error|pic|Permission/i.test(l)).slice(0, 4).join(' | ')}`);
      }
      assert.equal(sh(process.execPath, [out], { cwd: run }), wantOut, what);
    };
    mainModule('-sMAIN_MODULE=1 C at -O0', 'emcc.py', ['-sMAIN_MODULE=1', 'hello.c'], 'main0.js', 'hello 42 140\n');
    mainModule('-sMAIN_MODULE=1 C at -O2', 'emcc.py', ['-O2', '-sMAIN_MODULE=1', 'hello.c'], 'main2.js', 'hello 42 140\n');
    mainModule('-sMAIN_MODULE=2 C at -O2', 'emcc.py', ['-O2', '-sMAIN_MODULE=2', 'hello.c'], 'mainb.js', 'hello 42 140\n');
    mainModule('-sMAIN_MODULE=1 C++ with wasm exceptions', 'em++.py', ['-sMAIN_MODULE=1', '-fwasm-exceptions', 'eh.cpp'], 'maineh.js', 'caught boom y\n');
    mainModule('-sMAIN_MODULE=1 C++ with JS exceptions at -O2', 'em++.py', ['-O2', '-sMAIN_MODULE=1', '-fexceptions', 'eh.cpp'], 'maineh2.js', 'caught boom y\n');
    sh('python3', [join(t.EM, 'emcc.py'), '-O2', '-sSIDE_MODULE=1', 'side.c', '-o', 'side.wasm'], { cwd: run, env });
    mainModule('-sMAIN_MODULE=1 dlopen of a -sSIDE_MODULE', 'emcc.py', ['-sMAIN_MODULE=1', 'dl.c', '--embed-file', 'side.wasm@/side.wasm'], 'dl.js', 'side 42\n');
    console.log('== read-only sysroot: -sMAIN_MODULE=1 (-O0, -O2) and =2 C, C++ with wasm and JS exceptions, and a dlopen of a -sSIDE_MODULE link with nothing built and run');
    console.log(`PASS ${manifest.name}@${manifest.version}: every library in libs.txt, also as pic, and C and C++ (wasm and JS exceptions) link against the frozen sysroot and run, as -sMAIN_MODULE too`);
    code = 0;
  }
} catch (e) {
  console.log(`FAIL ${e.stack}${e.stderr ? `\n${e.stderr}` : ''}`);
} finally {
  spawnSync('chmod', ['-R', 'u+w', work]);
  rmSync(work, { recursive: true, force: true });
}
process.exitCode = code;
