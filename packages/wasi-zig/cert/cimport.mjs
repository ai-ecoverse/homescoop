export default async function (ctx) {
  const { run, write, assert } = ctx;
  const R = '/home/zi';
  await write('home/zi/c/ci.zig', 'const c = @cImport(@cInclude("stdio.h"));\npub fn main() void {\n    _ = c.printf("hi from cimport %d\\n", @as(c_int, 42));\n}\n');
  await write('home/zi/c/api.h', 'int add_two(int a, int b);\nstruct point { int x; int y; };\n#define LIMIT 10\n');
  await write('home/zi/x/e.cpp', '#include <map>\n#include <string>\n#include <cstdio>\nint main() { std::map<std::string, int> m{{"a", 1}}; std::printf("%d\\n", m.at("a")); return 0; }\n');
  const out = (r) => `rc=${r.status}\n--- stdout\n${r.stdout.slice(-1500)}\n--- stderr\n${r.stderr.slice(-2500)}`;
  const detached = async (tag, cmd, cwd, limitS = 1500) => {
    const start = await run(['bash', '-c', `rm -f ${tag}.rc; bash -c '${cmd} >${tag}.out 2>${tag}.err; echo $? > ${tag}.rc' </dev/null >/dev/null 2>&1 &`], { cwd });
    assert.equal(start.status, 0, `${tag}: start: ${out(start)}`);
    const t0 = Date.now();
    for (;;) {
      await new Promise((r) => setTimeout(r, 2000));
      const p = await run(['bash', '-c', `[ -s ${tag}.rc ] && { read -r rc < ${tag}.rc; echo "rc=$rc"; echo ---; cat ${tag}.out; echo ---; cat ${tag}.err; }; exit 0`], { cwd });
      const m = /^rc=(\d+)\n---\n([\s\S]*?)---\n([\s\S]*)$/.exec(p.stdout);
      if (m) {
        console.log(`cimport: ${tag} rc ${m[1]} in ${Math.round((Date.now() - t0) / 1000)} s`);
        return { status: Number(m[1]), stdout: m[2], stderr: m[3] };
      }
      assert.ok(Date.now() - t0 < limitS * 1000, `${tag}: no exit within ${limitS} s`);
    }
  };

  let r = await detached('ci', 'zig build-exe ci.zig -lc -target wasm32-wasi', `${R}/c`);
  assert.equal(r.status, 0, `#1061 zig build-exe of an @cImport program: ${out(r)}`);
  assert.doesNotMatch(r.stderr, /self exe path/, `#1061 ${out(r)}`);
  r = await run([`${R}/c/ci.wasm`], { cwd: `${R}/c` });
  assert.equal(r.status, 0, out(r));
  assert.equal(r.stdout, 'hi from cimport 42\n', `#1061 the @cImport program runs: ${out(r)}`);

  r = await detached('tc', 'zig translate-c -target wasm32-wasi api.h', `${R}/c`);
  assert.equal(r.status, 0, `#1061 zig translate-c: ${out(r)}`);
  assert.match(r.stdout, /pub extern fn add_two\(a: c_int, b: c_int\) c_int;/, `#1061 translate-c declares the function: ${out(r)}`);
  assert.match(r.stdout, /pub const struct_point = extern struct/, `#1061 and the struct: ${out(r)}`);
  assert.match(r.stdout, /pub const LIMIT = @as\(c_int, 10\);/, `#1061 and the macro: ${out(r)}`);

  r = await detached('cxx', 'zig c++ -target wasm32-wasi -O2 e.cpp -o e.wasm', `${R}/x`);
  assert.equal(r.status, 0, `#1062 zig c++ without -fno-exceptions links: ${out(r)}`);
  assert.doesNotMatch(r.stderr, /__cxa_throw|__cxa_allocate_exception/, `#1062 ${out(r)}`);
  r = await run([`${R}/x/e.wasm`], { cwd: `${R}/x` });
  assert.equal(r.status, 0, out(r));
  assert.equal(r.stdout, '1\n', `#1062 std::map::at works: ${out(r)}`);
  await write('home/zi/x/t.cpp', 'int main() { throw 1; }\n');
  r = await detached('throw', 'zig c++ -target wasm32-wasi t.cpp -o t.wasm', `${R}/x`);
  assert.notEqual(r.status, 0, `#1428 throw in user code doesn't compile: ${out(r)}`);
  assert.match(r.stderr, /cannot use 'throw' with exceptions disabled/, `#1428 clang says why: ${out(r)}`);
  await write('home/zi/x/try.cpp', 'int main() { try { } catch (...) { } return 0; }\n');
  r = await detached('try', 'zig c++ -target wasm32-wasi try.cpp -o try.wasm', `${R}/x`);
  assert.notEqual(r.status, 0, `#1428 try in user code doesn't compile either: ${out(r)}`);
  assert.match(r.stderr, /cannot use 'try' with exceptions disabled/, `#1428 clang says why: ${out(r)}`);
  r = await detached('fexc', 'zig c++ -target wasm32-wasi -fexceptions t.cpp -o t.wasm', `${R}/x`);
  assert.notEqual(r.status, 0, `#1062 an explicit -fexceptions wins over the default: ${out(r)}`);
  assert.doesNotMatch(r.stderr, /exceptions disabled/, `#1062 so throw compiles: ${out(r)}`);
  assert.match(r.stderr, /undefined symbol: __cxa_throw/, `#1062 and fails to link, the libc++abi has no __cxa_throw: ${out(r)}`);
  r = await detached('fexcoff', 'zig c++ -target wasm32-wasi -fexceptions -fno-exceptions t.cpp -o t.wasm', `${R}/x`);
  console.log(`cimport: control: -fexceptions -fno-exceptions (the last flag wins) rc ${r.status}, ${/exceptions disabled/.test(r.stderr) ? 'a compile error' : /__cxa_throw/.test(r.stderr) ? 'a link error' : 'neither'}`);
  await write('home/zi/x/at.cpp', '#include <map>\n#include <cstdio>\nint main() { std::map<int, int> m; std::printf("before\\n"); std::fflush(stdout); return m.at(1); }\n');
  r = await detached('at', 'zig c++ -target wasm32-wasi -O2 at.cpp -o at.wasm', `${R}/x`);
  assert.equal(r.status, 0, `#1428 std::map::at code compiles: ${out(r)}`);
  r = await run([`${R}/x/at.wasm`], { cwd: `${R}/x` });
  assert.notEqual(r.status, 0, `#1428 an exception inside libc++ aborts: ${out(r)}`);
  assert.equal(r.stdout, 'before\n', `#1428 the program ran up to the throw: ${out(r)}`);
  await write('home/zi/x/big.cpp', '#include <cstdint>\n#include <cstdio>\nint main() { std::printf("before\\n"); std::fflush(stdout); char *p = new char[SIZE_MAX - 64]; std::printf("%p\\n", (void *)p); return 0; }\n');
  r = await detached('new0', 'zig c++ -target wasm32-wasi -O0 big.cpp -o big0.wasm', `${R}/x`);
  assert.equal(r.status, 0, `#1428 a new[] that can't be satisfied compiles: ${out(r)}`);
  r = await run([`${R}/x/big0.wasm`], { cwd: `${R}/x` });
  assert.equal(r.status, 134, `#1428 the failed new[] aborts (SIGABRT, 134), as libc++ built without exceptions does: ${out(r)}`);
  assert.equal(r.stdout, 'before\n', `#1428 after what came before, with no pointer printed: ${out(r)}`);
  await write('home/zi/x/small.cpp', '#include <cstdio>\nint main() { std::printf("before\\n"); std::fflush(stdout); char *p = new char[64]; std::printf("%p\\n", (void *)p); return 0; }\n');
  r = await detached('newok', 'zig c++ -target wasm32-wasi -O0 small.cpp -o small.wasm', `${R}/x`);
  assert.equal(r.status, 0, `control: the same program with a new[] that can be satisfied compiles: ${out(r)}`);
  r = await run([`${R}/x/small.wasm`], { cwd: `${R}/x` });
  assert.equal(r.status, 0, `control: and exits 0, so the 134 above is the failed allocation: ${out(r)}`);
  assert.match(r.stdout, /^before\n0x[0-9a-f]+\n$/, `control: printing the pointer: ${out(r)}`);

  console.log('cimport: @cImport and translate-c work; zig c++ links without -fno-exceptions; throw and try don\'t compile, -fexceptions fails to link on __cxa_throw, a libc++ throw and a failed new[] abort');
}
