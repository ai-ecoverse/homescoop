export default async function (ctx) {
  const { run, write, assert } = ctx;
  const R = '/home/zi';
  await write('home/zi/c/io.h', '#include <stdio.h>\n');
  await write('home/zi/c/ci.zig', 'const c = @import("io.zig");\npub fn main() void {\n    _ = c.printf("hi from stdio.h %d\\n", @as(c_int, 42));\n}\n');
  await write('home/zi/c/old.zig', 'const c = @cImport(@cInclude("stdio.h"));\npub fn main() void {\n    _ = c.printf("hi\\n");\n}\n');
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

  let r = await detached('io', 'zig translate-c -lc -target wasm32-wasi io.h', `${R}/c`);
  assert.equal(r.status, 0, `#1061 zig translate-c of stdio.h: ${out(r)}`);
  assert.doesNotMatch(r.stderr, /self exe path/, `#1061 ${out(r)}`);
  r = await run(['mv', 'io.out', 'io.zig'], { cwd: `${R}/c` });
  assert.equal(r.status, 0, out(r));
  r = await detached('ci', 'zig build-exe ci.zig -lc -target wasm32-wasi', `${R}/c`);
  assert.equal(r.status, 0, `#1061 zig build-exe of a program that imports the translated stdio.h: ${out(r)}`);
  r = await run([`${R}/c/ci.wasm`], { cwd: `${R}/c` });
  assert.equal(r.status, 0, out(r));
  assert.equal(r.stdout, 'hi from stdio.h 42\n', `#1061 and it runs: ${out(r)}`);
  r = await detached('old', 'zig build-exe old.zig -lc -target wasm32-wasi', `${R}/c`);
  assert.equal(r.status, 1, `Zig 0.17 has no @cImport: ${out(r)}`);
  assert.match(r.stderr, /old\.zig:1:11: error: invalid builtin function: '@cImport'/, `and says so: ${out(r)}`);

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
  await write('home/zi/x/at.cpp', '#include <map>\n#include <cstdio>\nint main() { std::map<int, int> m; std::printf("before\\n"); std::fflush(stdout); return m.at(1); }\n');
  r = await detached('at', 'zig c++ -target wasm32-wasi -O2 at.cpp -o at.wasm', `${R}/x`);
  assert.equal(r.status, 0, `#1428 std::map::at code compiles: ${out(r)}`);
  r = await run([`${R}/x/at.wasm`], { cwd: `${R}/x` });
  assert.notEqual(r.status, 0, `#1428 an exception inside libc++ aborts: ${out(r)}`);
  assert.equal(r.stdout, 'before\n', `#1428 the program ran up to the throw: ${out(r)}`);

  console.log('cimport: translate-c works, @cImport is refused; zig c++ links without -fno-exceptions; throw doesn\'t compile, a libc++ throw aborts');
}
