const PREVIEW1 = /^(args_|environ_|clock_|fd_|path_|poll_oneoff|proc_exit|proc_raise|sched_yield|random_get|sock_)/;

const FILES = {
  'run/hello.zig': [
    'const std = @import("std");',
    'pub fn main(init: std.process.Init) !void {',
    '    const args = try init.minimal.args.toSlice(init.arena.allocator());',
    '    std.debug.print("zig run: {d} args, last {s}\\n", .{ args.len, args[args.len - 1] });',
    '    std.process.exit(5);',
    '}',
    '',
  ].join('\n'),
  'run/t.zig': [
    'const std = @import("std");',
    'fn add(a: i32, b: i32) i32 { return a + b; }',
    'test "add" { try std.testing.expectEqual(@as(i32, 5), add(2, 3)); }',
    'test "inverse" { try std.testing.expect(add(-7, 7) == 0); }',
    '',
  ].join('\n'),
  'run/f.zig': [
    'const std = @import("std");',
    'fn add(a: i32, b: i32) i32 { return a + b; }',
    'test "wrong sum" { try std.testing.expectEqual(@as(i32, 6), add(2, 3)); }',
    '',
  ].join('\n'),
  'cc/geo.h': 'double hyp(double a, double b);\ndouble croot(double x);\n',
  'cc/geo.c': '#include <math.h>\n#include "geo.h"\ndouble hyp(double a, double b) { return hypot(a, b); }\ndouble croot(double x) { return cbrt(x); }\n',
  'cc/main.c': '#include <stdio.h>\n#include <stdlib.h>\n#include "geo.h"\nint main(int argc, char **argv) { double x = argc > 1 ? atof(argv[1]) : 27.0; printf("hyp=%.1f cbrt=%.1f\\n", hyp(3, atof("4")), croot(x)); return 0; }\n',
  'ar/u.c': 'int twice(int x) { return 2 * x; }\n',
  'ar/um.c': '#include <stdio.h>\nint twice(int);\nint main(int argc, char **argv) { (void)argv; printf("twice=%d\\n", twice(argc + 20)); return 0; }\n',
  'reactor/sq.c': 'int sq(int x) { return x * x; }\n',
};

const KIT = {
  'build.zig': [
    'const std = @import("std");',
    'pub fn build(b: *std.Build) void {',
    '    const target = b.standardTargetOptions(.{});',
    '    const optimize = b.standardOptimizeOption(.{});',
    '    b.dependOnFileContents(b.path("assets/word.txt"));',
    '    const word = b.root.root_dir.handle.readFileAlloc(b.graph.io, "assets/word.txt", b.allocator, .limited(64)) catch @panic("assets/word.txt");',
    '    const mod = b.createModule(.{ .root_source_file = b.path("src/main.zig"), .target = target, .optimize = optimize });',
    '    mod.addAnonymousImport("word", .{ .root_source_file = b.path("assets/word.txt") });',
    '    const exe = b.addExecutable(.{ .name = std.mem.trim(u8, word, "\\n"), .root_module = mod });',
    '    b.installArtifact(exe);',
    '    b.installFile("assets/word.txt", "share/word.txt");',
    '    const run = b.addRunArtifact(exe);',
    '    run.addFileArg(b.path("assets/word.txt"));',
    '    run.addPassthruArgs();',
    '    b.step("run", "Run in the current directory").dependOn(&run.step);',
    '    for ([_][]const u8{ ".", "assets" }, [_][]const u8{ "run-root", "run-assets" }) |dir, name| {',
    '        const there = b.addRunArtifact(exe);',
    '        there.setCwd(b.path(dir));',
    '        b.step(name, "Run in a directory of the project").dependOn(&there.step);',
    '    }',
    '    const tests = b.addTest(.{ .root_module = mod });',
    '    b.step("test", "Run the tests").dependOn(&b.addRunArtifact(tests).step);',
    '}',
    '',
  ].join('\n'),
  'src/main.zig': [
    'const std = @import("std");',
    'const word = @embedFile("word");',
    'pub fn main(init: std.process.Init) !void {',
    '    const cwd = std.Io.Dir.cwd();',
    '    const args = try init.minimal.args.toSlice(init.arena.allocator());',
    '    const places = [_][2][]const u8{ .{ "word.txt", "assets" }, .{ "build.zig", "project" }, .{ "here.txt", "deep" } };',
    '    const place = for (places) |p| {',
    '        if (cwd.access(init.io, p[0], .{})) |_| break p[1] else |_| {}',
    '    } else "elsewhere";',
    '    std.debug.print("word {s}in {s}\\n", .{ word, place });',
    '    for (args[1..]) |a| std.debug.print("{s} {s}\\n", .{ if (cwd.access(init.io, a, .{})) |_| "file" else |_| "word", std.fs.path.basename(a) });',
    '}',
    'test "word" { try std.testing.expectEqualStrings("kit\\n", word); }',
    '',
  ].join('\n'),
  'src/deep/here.txt': 'here\n',
  'assets/word.txt': 'kit\n',
};
const STUB = 'pub fn build(b: *@import("std").Build) void { _ = b; }\n';

function sections(bytes) {
  const out = [];
  let at = 8;
  const leb = () => {
    let r = 0, s = 0, b;
    do { b = bytes[at++]; r += (b & 127) * 2 ** s; s += 7; } while (b & 128);
    return r;
  };
  while (at < bytes.length) {
    const id = bytes[at++];
    const size = leb();
    const end = at + size;
    let name = '';
    if (id === 0) {
      const n = leb();
      name = Buffer.from(bytes.subarray(at, at + n)).toString('utf8');
    }
    out.push({ id, name });
    at = end;
  }
  return out;
}

export default async function (ctx) {
  const { run, write, readBytes, read, assert, addUser } = ctx;
  const R = '/home/zw';
  const LIB = '/node_modules/@ai-ecoverse/wasi-zig/lib';
  for (const [path, text] of Object.entries(FILES)) await write(`home/zw/${path}`, text);
  const named = (zon) => /^\s*\.name = .*$/m.exec(zon)?.[0].trim() ?? `no .name line in: ${zon.slice(0, 300)}`;
  const out = (r) => `rc=${r.status}\n--- stdout\n${r.stdout.slice(-1500)}\n--- stderr\n${r.stderr.slice(-2500)}`;
  const detached = async (tag, cmd, cwd, { user, limitS = 1500 } = {}) => {
    const start = await run(['bash', '-c', `rm -f ${tag}.rc; bash -c '${cmd} >${tag}.out 2>${tag}.err; echo $? > ${tag}.rc' </dev/null >/dev/null 2>&1 &`], { cwd, user });
    assert.equal(start.status, 0, `${tag}: start: ${out(start)}`);
    const t0 = Date.now();
    for (;;) {
      await new Promise((r) => setTimeout(r, 2000));
      const p = await run(['bash', '-c', `[ -s ${tag}.rc ] && { read -r rc < ${tag}.rc; echo "rc=$rc"; echo ---; cat ${tag}.out; echo ---; cat ${tag}.err; }; exit 0`], { cwd, user });
      const m = /^rc=(\d+)\n---\n([\s\S]*?)---\n([\s\S]*)$/.exec(p.stdout);
      if (m) {
        console.log(`workflows: ${tag} rc ${m[1]} in ${Math.round((Date.now() - t0) / 1000)} s`);
        return { status: Number(m[1]), stdout: m[2], stderr: m[3] };
      }
      assert.ok(Date.now() - t0 < limitS * 1000, `${tag}: no exit within ${limitS} s`);
    }
  };
  const program = async (name, path) => {
    const bytes = await readBytes(path.slice(1));
    assert.ok(bytes && bytes.length, `${name}: ${path} written`);
    if (!bytes || !bytes.length) return { exports: [], sections: [], bytes };
    const mod = new WebAssembly.Module(bytes);
    const list = WebAssembly.Module.imports(mod);
    assert.deepEqual(list.filter((i) => i.module !== 'wasi_snapshot_preview1' || !PREVIEW1.test(i.name)).map((i) => `${i.module}.${i.name}`), [], `${name}: preview1 imports only`);
    const s = sections(bytes);
    assert.ok(!s.some((x) => x.id === 8), `${name}: no start section`);
    return { mod, exports: WebAssembly.Module.exports(mod).map((e) => e.name), sections: s, bytes };
  };

  const hidden = async (path, tag, cmd, cwd) => {
    const h = await run(['mv', path, `${path}.off`], { cwd: '/' });
    assert.equal(h.status, 0, `control: hide ${path}: ${out(h)}`);
    try {
      return await detached(tag, cmd, cwd);
    } finally {
      const back = await run(['mv', `${path}.off`, path], { cwd: '/' });
      assert.equal(back.status, 0, `control: restore ${path}: ${out(back)}`);
    }
  };

  let r = await run(['mkdir', '-p', `${R}/hello`, `${R}/noinit`, `${R}/my-app.2`, `${R}/stale`, `${R}/guard`], { cwd: R });
  assert.equal(r.status, 0, out(r));
  r = await detached('init', 'zig init', `${R}/hello`);
  assert.equal(r.status, 0, `zig init: ${out(r)}`);
  assert.doesNotMatch(r.stderr, /self exe path|unable to find zig installation directory/, `zig init finds its templates in ZIG_LIB_DIR: ${out(r)}`);
  for (const f of ['build.zig', 'build.zig.zon', 'src/main.zig', 'src/root.zig']) assert.ok(await read(`home/zw/hello/${f}`), `zig init wrote ${f}`);
  const zon = (await read('home/zw/hello/build.zig.zon')) ?? '';
  assert.match(zon, /\.name = \.hello,/, `#2715 zig init in /home/zw/hello names the project hello, after its directory (0028: the cwd from PWD, the same directory as .): ${named(zon)}`);
  assert.match((await read('home/zw/hello/src/main.zig')) ?? '', /@import\("hello"\)/, '#2715 main.zig imports the module by that name');

  r = await detached('initcd', '(cd my-app.2 && zig init --minimal)', R);
  assert.equal(r.status, 0, `#2715 bash cd my-app.2, then zig init --minimal: ${out(r)}`);
  const mini = (await read('home/zw/my-app.2/build.zig.zon')) ?? '';
  assert.match(mini, /\.name = \.my_app_2,/, `#2715 after bash's cd, the name is the new directory's, made a Zig name as upstream does (my-app.2 is my_app_2): ${named(mini)}`);

  const erin = await addUser({ name: 'erin' });
  for (const { who, uid, H, user } of [{ who: 'root', uid: 0, H: R }, { who: 'erin', uid: erin.uid, H: '/home/erin', user: 'erin' }]) {
    const K = `${H}/kit`;
    const D = `${K}/src/deep`;
    const k = (tag, cmd, cwd) => detached(tag, cmd, cwd, { user });
    for (const [path, text] of Object.entries(KIT)) await write(`${K}/${path}`, text);
    for (const path of ['decoy/build.zig', 'fetch-kit.2/build.zig', 'fetch-stale/build.zig']) await write(`${H}/${path}`, STUB);
    r = await run(['bash', '-c', `mkdir -p ${H}/dep_kit ${H}/fetch-kit.2/src ${H}/nobuild && ln -s ../kit/src/deep ${H}/decoy/deep${user ? ` && chown -hR ${uid}:${erin.gid} ${H} && chmod 755 ${H}` : ''}`], { cwd: '/' });
    assert.equal(r.status, 0, `#2725 ${who}: setup: ${out(r)}`);

    r = await k('sub', 'zig build --summary all', D);
    assert.equal(r.status, 0, `#2725 ${who}: zig build in kit/src/deep finds kit/build.zig (0029): ${out(r)}`);
    r = await run(['bash', '-c', `stat -c '%u %n' .zig-cache zig-out/bin/kit.wasm zig-out/share/word.txt; ls -A src/deep`], { cwd: K, user });
    assert.equal(r.stdout, `${uid} .zig-cache\n${uid} zig-out/bin/kit.wasm\n${uid} zig-out/share/word.txt\nhere.txt\nsub.err\nsub.out\nsub.rc\n`, `#2725 ${who}: the cache and the output are ${who}'s, in the project, not in src/deep: ${out(r)}`);
    r = await k('subrun', 'zig build run -- alpha', D);
    assert.equal(r.status, 0, `#2725 ${who}: zig build run from kit/src/deep: ${out(r)}`);
    assert.equal(r.stderr, 'word kit\nin deep\nfile word.txt\nword alpha\n', `#2725 ${who}: it runs in the current directory, as on Linux, and b.path's file opens from there: ${out(r)}`);
    r = await k('subtest', 'zig build test --summary all', D);
    assert.equal(r.status, 0, `#2725 ${who}: zig build test from kit/src/deep: ${out(r)}`);
    assert.match(r.stderr, /1\/1 tests passed/, `#2725 ${who}: and the test runs: ${out(r)}`);
    for (const [step, place] of [['run-root', 'project'], ['run-assets', 'assets']]) {
      for (const [tag, cwd] of [['sub', D], ['top', K]]) {
        r = await k(`${tag}${step}`, `zig build ${step}`, cwd);
        assert.equal(r.status, 0, `#2725 ${who}: zig build ${step} (0030) from ${cwd}: ${out(r)}`);
        assert.equal(r.stderr, `word kit\nin ${place}\n`, `#2725 ${who}: the run step's setCwd is the program's directory: ${out(r)}`);
      }
    }
    r = await k('link', '(cd decoy/deep && zig build run)', H);
    assert.equal(r.stderr, 'word kit\nin deep\nfile word.txt\n', `#2725 ${who}: through a symlink, the parents are the real directory's, as on Linux, not decoy/build.zig: ${out(r)}`);
    r = await k('substale', `env PWD=${D} zig build`, `${H}/nobuild`);
    assert.equal(r.status, 1, `#2725 ${who} control: a stale PWD that names a project is not taken: ${out(r)}`);
    assert.match(r.stderr, /no build\.zig file found, in the current directory or any parent directories/, `#2725 ${who} control: and zig build says so, as before: ${out(r)}`);

    r = await k('dep', 'zig init --minimal', `${H}/dep_kit`);
    assert.equal(r.status, 0, `#2725 ${who}: a package to fetch: ${out(r)}`);
    r = await k('fetch', 'zig fetch --save ../dep_kit', `${H}/fetch-kit.2`);
    assert.equal(r.status, 0, `#2725 ${who}: zig fetch --save without a build.zig.zon: ${out(r)}`);
    const fetched = (await read(`${H}/fetch-kit.2/build.zig.zon`)) ?? '';
    assert.match(fetched, /\.name = \.fetch_kit_2,/, `#2725 ${who}: the new build.zig.zon has the directory's name (fetch-kit.2 is fetch_kit_2), not foo: ${named(fetched)}`);
    assert.match(fetched, /\.dep_kit = \.\{\s*\.url = "\.\.\/dep_kit",/, `#2725 ${who}: with the dependency: ${fetched}`);
    r = await k('fetchsub', 'zig fetch --save=again ../../dep_kit', `${H}/fetch-kit.2/src`);
    assert.equal(r.status, 0, `#2725 ${who}: zig fetch --save from a subdirectory: ${out(r)}`);
    assert.match((await read(`${H}/fetch-kit.2/build.zig.zon`)) ?? '', /\.again = \.\{\s*\.url = "\.\.\/\.\.\/dep_kit",/, `#2725 ${who}: saves into the project's build.zig.zon`);
    r = await k('fetchstale', `env PWD=${H}/fetch-kit.2 zig fetch --save ../dep_kit`, `${H}/fetch-stale`);
    assert.equal(r.status, 0, `#2725 ${who} control: zig fetch --save with a stale PWD: ${out(r)}`);
    const unnamed = (await read(`${H}/fetch-stale/build.zig.zon`)) ?? '';
    assert.match(unnamed, /\.name = \.fetch_stale,/, `#2725 ${who} control: the new build.zig.zon has the real directory's name, not the stale PWD's: ${named(unnamed)}`);
  }

  r = await detached('initstale', 'env PWD=/home/zw/hello zig init --minimal', `${R}/stale`);
  assert.equal(r.status, 0, `#2715 zig init --minimal with a stale PWD: ${out(r)}`);
  const stale = (await read('home/zw/stale/build.zig.zon')) ?? '';
  assert.match(stale, /\.name = \.stale,/, `#2715 a stale PWD doesn't matter: the name is the real directory's, as on Linux: ${named(stale)}`);

  r = await detached('initguard', `(cd guard && env PWD=${R}/hello ${LIB}/prebuilt/tools/maker.wasm init --zig-lib=${LIB} --zig=zig --global-cache=${R}/.cache/zig --seed=0x1 --minimal)`, R);
  assert.equal(r.status, 0, `#2715 control: maker itself with a stale PWD: ${out(r)}`);
  const guard = (await read('home/zw/guard/build.zig.zon')) ?? '';
  assert.match(guard, /\.name = \.foo,/, `#2715 control: maker doesn't take a PWD that names another directory than ., and keeps upstream's fallback name, foo: ${named(guard)}`);

  r = await hidden(`${LIB}/init`, 'noinit', 'zig init', `${R}/noinit`);
  assert.notEqual(r.status, 0, `control: without ZIG_LIB_DIR's init/, zig init fails: ${out(r)}`);
  assert.match(r.stderr, /unable to open zig project template directory \/node_modules\/@ai-ecoverse\/wasi-zig\/lib\/init: FileNotFound/, `control: zig init looks for its templates in ZIG_LIB_DIR (the package's lib/): ${out(r)}`);
  assert.ok(!(await read('home/zw/noinit/build.zig')), 'control: and writes nothing');

  r = await detached('build', 'zig build', `${R}/hello`);
  assert.equal(r.status, 0, `zig build of the template: ${out(r)}`);
  const app = await program('init-app', `${R}/hello/zig-out/bin/hello.wasm`);
  assert.ok(app.exports.includes('_start'), 'init-app: exports _start');

  r = await detached('buildrun', 'zig build run -- alpha beta', `${R}/hello`);
  assert.equal(r.status, 0, `zig build run: ${out(r)}`);
  assert.match(r.stderr, /All your codebase are belong to us\./, `zig build run runs the template: ${out(r)}`);
  assert.match(r.stderr, /info: arg: alpha\n[\s\S]*info: arg: beta\n/, `with the arguments after --: ${out(r)}`);
  assert.equal(r.stdout, 'Run `zig build test` to run the tests.\n', `and its stdout: ${out(r)}`);

  r = await detached('buildtest', 'zig build test --summary all', `${R}/hello`);
  assert.equal(r.status, 0, `zig build test of the template: ${out(r)}`);
  const sum = /Build Summary: (\d+)\/(\d+) steps succeeded[^\n]*; (\d+)\/(\d+) tests passed([^\n]*)/.exec(r.stderr);
  assert.ok(sum, `zig build test --summary all reports the template's tests: ${out(r)}`);
  if (sum) {
    console.log(`workflows: zig build test: ${sum[0]}`);
    assert.equal(sum[1], sum[2], `every step succeeded: ${sum[0]}`);
    assert.ok(Number(sum[3]) >= 2, `the template's tests ran and passed: ${sum[0]}`);
    assert.doesNotMatch(sum[5], /failed|crashed|timed out/, `none failed: ${sum[0]}`);
  }

  r = await detached('run', 'zig run hello.zig -- a bc', `${R}/run`);
  assert.equal(r.status, 5, `zig run passes the program's exit status: ${out(r)}`);
  assert.equal(r.stderr, 'zig run: 3 args, last bc\n', `zig run runs it with the arguments after --: ${out(r)}`);

  r = await detached('test', 'zig test t.zig', `${R}/run`);
  assert.equal(r.status, 0, `zig test: ${out(r)}`);
  assert.match(r.stderr, /All 2 tests passed\./, `zig test runs both tests: ${out(r)}`);
  r = await detached('testfail', 'zig test f.zig', `${R}/run`);
  assert.equal(r.status, 1, `zig test of a failing test exits 1: ${out(r)}`);
  assert.match(r.stderr, /expected 6, found 5/, `and says what failed: ${out(r)}`);
  assert.match(r.stderr, /0 passed; 0 skipped; 1 failed\./, `and counts it: ${out(r)}`);
  assert.match(r.stderr, /the following test command failed with exit code 1/, `and zig test says the test program failed: ${out(r)}`);

  r = await run(['bash', '-c', 'test ! -e /node_modules/@ai-ecoverse/wasi-zig/lib/libc/wasi && test ! -e /node_modules/@ai-ecoverse/wasi-zig-libc-src && test -f /node_modules/@ai-ecoverse/wasi-zig/lib/prebuilt/wasm32-wasi/crt1-reactor.o'], { cwd: R });
  assert.equal(r.status, 0, `0025/0026: wasi-libc's C sources are not installed, so every C build below links lib/prebuilt: ${out(r)}`);

  r = await detached('geo', 'zig cc -target wasm32-wasi -O2 main.c geo.c -lm -o geo.wasm', `${R}/cc`);
  assert.equal(r.status, 0, `zig cc of two translation units with -lm: ${out(r)}`);
  const plain = await program('cc-two-tu', `${R}/cc/geo.wasm`);
  r = await run([`${R}/cc/geo.wasm`, '64'], { cwd: `${R}/cc` });
  assert.equal(r.status, 0, out(r));
  assert.equal(r.stdout, 'hyp=5.0 cbrt=4.0\n', `the two units link, with libm's hypot and cbrt: ${out(r)}`);
  console.log(`workflows: zig cc -O2 without -g: ${plain.sections.some((x) => x.name === '.debug_info') ? 'DWARF' : 'no DWARF'} (zig strips with -s or in ReleaseSmall)`);
  r = await detached('geos', 'zig cc -target wasm32-wasi -O2 -s main.c geo.c -lm -o geo-s.wasm', `${R}/cc`);
  assert.equal(r.status, 0, `control: zig cc -s: ${out(r)}`);
  const stripped = await program('cc-s', `${R}/cc/geo-s.wasm`);
  assert.ok(!stripped.sections.some((x) => x.name === '.debug_info'), `control: zig cc -s leaves no .debug_info: ${stripped.sections.map((x) => x.name).filter(Boolean).join(',')}`);
  assert.ok(stripped.bytes && !stripped.bytes.includes(Buffer.from('geo.c')), 'control: and no mention of geo.c');

  r = await detached('geog', 'zig cc -target wasm32-wasi -g main.c geo.c -lm -o geo-g.wasm', `${R}/cc`);
  assert.equal(r.status, 0, `zig cc -g: ${out(r)}`);
  const dbg = await program('cc-g', `${R}/cc/geo-g.wasm`);
  const names = dbg.sections.filter((s) => s.id === 0).map((s) => s.name);
  assert.ok(names.includes('.debug_info') && names.includes('.debug_line'), `zig cc -g emits DWARF (.debug_info, .debug_line): ${names.join(',')}`);
  assert.ok(dbg.bytes && dbg.bytes.includes(Buffer.from('geo.c')), 'the DWARF names geo.c');
  r = await run([`${R}/cc/geo-g.wasm`, '8'], { cwd: `${R}/cc` });
  assert.equal(r.stdout, 'hyp=5.0 cbrt=2.0\n', `the -g build runs: ${out(r)}`);

  r = await detached('arc', 'zig cc -target wasm32-wasi -O2 -c u.c -o u.o', `${R}/ar`);
  assert.equal(r.status, 0, `zig cc -c: ${out(r)}`);
  r = await detached('ar', 'zig ar rcs libu.a u.o', `${R}/ar`);
  assert.equal(r.status, 0, `zig ar rcs: ${out(r)}`);
  const lib = await readBytes('home/zw/ar/libu.a');
  assert.ok(lib && lib.subarray(0, 8).toString('latin1') === '!<arch>\n', 'zig ar writes an ar archive');
  r = await detached('art', 'zig ar t libu.a', `${R}/ar`);
  assert.equal(r.stdout, 'u.o\n', `zig ar t lists the member: ${out(r)}`);
  r = await detached('arlink', 'zig cc -target wasm32-wasi -O2 um.c -L. -lu -o um.wasm', `${R}/ar`);
  assert.equal(r.status, 0, `zig cc -L. -lu links the archive: ${out(r)}`);
  await program('cc-ar', `${R}/ar/um.wasm`);
  r = await run([`${R}/ar/um.wasm`], { cwd: `${R}/ar` });
  assert.equal(r.stdout, 'twice=42\n', `the program calls into libu.a: ${out(r)}`);

  await write('home/zw/reactor/sq0.c', 'int sq(int x) { return x * x + 0; }\n');
  r = await hidden(`${LIB}/prebuilt/wasm32-wasi/crt1-reactor.o`, 'noreactor', 'zig cc -target wasm32-wasi -O2 -mexec-model=reactor -Wl,--export=sq sq0.c -o sq0.wasm', `${R}/reactor`);
  assert.notEqual(r.status, 0, `0025/0026 control: without lib/prebuilt's crt1-reactor.o, the reactor needs wasi-libc's sources: ${out(r)}`);
  assert.match(r.stderr, /wasi-libc for this target builds from its C sources, which are not installed/, `0026 control: and says so: ${out(r)}`);

  r = await detached('reactor', 'zig cc -target wasm32-wasi -O2 -mexec-model=reactor -Wl,--export=sq sq.c -o sq.wasm', `${R}/reactor`);
  assert.equal(r.status, 0, `zig cc -mexec-model=reactor (lib/prebuilt's crt1-reactor.o): ${out(r)}`);
  assert.doesNotMatch(r.stderr, /C sources, which are not installed/, `the reactor crt is prebuilt: ${out(r)}`);
  const re = await program('cc-reactor', `${R}/reactor/sq.wasm`);
  assert.ok(re.exports.includes('_initialize'), `a reactor exports _initialize: ${re.exports.join(',')}`);
  assert.ok(re.exports.includes('sq'), `and the --export'ed sq: ${re.exports.join(',')}`);
  assert.ok(!re.exports.includes('_start'), `and no _start: ${re.exports.join(',')}`);
  if (re.mod) {
    const called = [];
    const env = {};
    for (const i of WebAssembly.Module.imports(re.mod)) {
      env[i.module] ??= {};
      env[i.module][i.name] = () => {
        called.push(i.name);
        return 52;
      };
    }
    const inst = new WebAssembly.Instance(re.mod, env);
    inst.exports._initialize();
    assert.equal(inst.exports.sq(7), 49, 'the reactor, initialized, answers sq(7)');
    assert.deepEqual(called, [], 'without calling WASI');
  }

  console.log('workflows: zig init + zig build/run/test, also from a subdirectory, and zig fetch --save (root and erin); zig run and zig test; zig cc two units -lm, -g, -c + zig ar rcs + -L. -lu; a reactor with --export=sq');
}
