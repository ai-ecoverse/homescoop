export default async function (ctx) {
  const { run, write, read, assert, addUser } = ctx;
  const carol = await addUser({ name: 'carol' });
  const H = '/home/carol';
  await write('home/carol/c/ci.zig', [
    'const c = @import("both.zig");',
    'pub fn main() void {',
    '    _ = c.printf("carol: strlen=%d\\n", @as(c_int, @intCast(c.strlen("seven"))));',
    '}',
    '',
  ].join('\n'));
  await write('home/carol/c/both.h', '#include <stdio.h>\n#include <string.h>\n');
  await write('home/carol/tc/build.zig', [
    'const std = @import("std");',
    'pub fn build(b: *std.Build) void {',
    '    const target = b.standardTargetOptions(.{});',
    '    const optimize = b.standardOptimizeOption(.{});',
    '    const tc = b.addTranslateC(.{ .root_source_file = b.path("src/point.h"), .target = target, .optimize = optimize });',
    '    const exe = b.addExecutable(.{',
    '        .name = "tc",',
    '        .root_module = b.createModule(.{',
    '            .root_source_file = b.path("src/main.zig"),',
    '            .target = target,',
    '            .optimize = optimize,',
    '            .imports = &.{.{ .name = "point", .module = tc.createModule() }},',
    '        }),',
    '    });',
    '    b.installArtifact(exe);',
    '}',
    '',
  ].join('\n'));
  await write('home/carol/tc/src/point.h', 'struct point { int x; int y; };\n#define ORIGIN_X 42\n');
  await write('home/carol/tc/src/main.zig', [
    'const std = @import("std");',
    'const point = @import("point");',
    'pub fn main() void {',
    '    const p = point.struct_point{ .x = point.ORIGIN_X, .y = 0 };',
    '    std.debug.print("x={d}\\n", .{p.x});',
    '}',
    '',
  ].join('\n'));
  await write('home/carol/x/v.cpp', '#include <vector>\n#include <cstdio>\nint main() { std::vector<int> v{1, 2, 3}; std::printf("at=%d\\n", v.at(2)); return 0; }\n');
  await write('home/carol/x/t.cpp', 'int main() { throw 1; }\n');
  const out = (r) => `rc=${r.status}\n--- stdout\n${r.stdout.slice(-1500)}\n--- stderr\n${r.stderr.slice(-2500)}`;
  let r = await run(['bash', '-c', `chown -R ${carol.uid}:${carol.gid} ${H} && chmod 755 ${H}`], { cwd: '/home' });
  assert.equal(r.status, 0, `setup: ${out(r)}`);
  const detached = async (tag, cmd, cwd, limitS = 1500) => {
    const start = await run(['bash', '-c', `rm -f ${tag}.rc; bash -c '${cmd} >${tag}.out 2>${tag}.err; echo $? > ${tag}.rc' </dev/null >/dev/null 2>&1 &`], { cwd, user: 'carol' });
    assert.equal(start.status, 0, `${tag}: start: ${out(start)}`);
    const t0 = Date.now();
    for (;;) {
      await new Promise((res) => setTimeout(res, 2000));
      const p = await run(['bash', '-c', `[ -s ${tag}.rc ] && { read -r rc < ${tag}.rc; echo "rc=$rc"; echo ---; cat ${tag}.out; echo ---; cat ${tag}.err; }; exit 0`], { cwd, user: 'carol' });
      const m = /^rc=(\d+)\n---\n([\s\S]*?)---\n([\s\S]*)$/.exec(p.stdout);
      if (m) {
        console.log(`user-translate: ${tag} rc ${m[1]} in ${Math.round((Date.now() - t0) / 1000)} s`);
        return { status: Number(m[1]), stdout: m[2], stderr: m[3] };
      }
      assert.ok(Date.now() - t0 < limitS * 1000, `${tag}: no exit within ${limitS} s`);
    }
  };
  const translated = async (dir) => {
    const l = await run(['bash', '-c', `shopt -s nullglob; for f in ${dir}/o/*/both.zig; do stat -c '%u %n' "$f"; done; exit 0`], { cwd: '/home' });
    return l.stdout.split('\n').filter(Boolean);
  };

  r = await run(['bash', '-c', 'echo "$HOME"; id -u'], { cwd: H, user: 'carol' });
  assert.equal(r.stdout, `${H}\n${carol.uid}\n`, `carol runs as herself, with her own HOME: ${out(r)}`);
  const rootHome = (await run(['bash', '-c', 'echo "$HOME"'], { cwd: '/home' })).stdout.trim();
  const rootBefore = await translated(`${rootHome}/.cache/zig`);

  r = await detached('both', 'zig translate-c -lc -target wasm32-wasi both.h', `${H}/c`);
  assert.equal(r.status, 0, `#1061 carol's zig translate-c of stdio.h and string.h: ${out(r)}`);
  assert.doesNotMatch(r.stderr, /self exe path|AccessDenied|PermissionDenied/, `#1061 ${out(r)}`);
  r = await run(['mv', 'both.out', 'both.zig'], { cwd: `${H}/c`, user: 'carol' });
  assert.equal(r.status, 0, out(r));
  r = await detached('ci', 'zig build-exe ci.zig -lc -target wasm32-wasi', `${H}/c`);
  assert.equal(r.status, 0, `#1061 carol's program that imports them builds: ${out(r)}`);
  r = await run([`${H}/c/ci.wasm`], { cwd: `${H}/c`, user: 'carol' });
  assert.equal(r.stdout, 'carol: strlen=5\n', `#1061 and runs, with printf and strlen from the headers: ${out(r)}`);
  const mine = await translated(`${H}/.cache/zig`);
  assert.ok(mine.length > 0, `carol's translation is in her own ~/.cache/zig: ${mine.join(', ') || 'none'}`);
  assert.ok(mine.every((l) => l.startsWith(`${carol.uid} `)), `and hers: ${mine.join(', ')}`);
  const own = mine.length ? await read(mine[0].slice(mine[0].indexOf(' ') + 1).slice(1)) : '';
  assert.match(own ?? '', /pub extern fn strlen\(/, 'with string.h translated');
  assert.match(own ?? '', /pub extern fn printf\(/, 'and stdio.h');
  r = await run(['stat', '-c', '%u', `${H}/.cache`, `${H}/.cache/zig`], { cwd: '/home' });
  assert.equal(r.stdout, `${carol.uid}\n${carol.uid}\n`, `carol's ~/.cache and ~/.cache/zig are hers: ${out(r)}`);
  assert.deepEqual(await translated(`${rootHome}/.cache/zig`), rootBefore, `root's cache (${rootHome}/.cache/zig) has no new translation from carol's`);

  r = await detached('tcb', 'zig build', `${H}/tc`);
  assert.equal(r.status, 0, `#1061 carol's zig build with b.addTranslateC: ${out(r)}`);
  assert.doesNotMatch(r.stderr, /self exe path/, `#1061 ${out(r)}`);
  r = await run([`${H}/tc/zig-out/bin/tc.wasm`], { cwd: `${H}/tc`, user: 'carol' });
  assert.equal(r.status, 0, out(r));
  assert.equal(r.stderr, 'x=42\n', `#1061 main.zig uses the translated struct and #define: ${out(r)}`);
  r = await run(['stat', '-c', '%u', `${H}/tc/zig-out/bin/tc.wasm`], { cwd: '/home' });
  assert.equal(r.stdout, `${carol.uid}\n`, `the build output is carol's: ${out(r)}`);

  r = await detached('vec', 'zig c++ -target wasm32-wasi -O2 v.cpp -o v.wasm', `${H}/x`);
  assert.equal(r.status, 0, `#1062 carol's zig c++ of std::vector::at links: ${out(r)}`);
  r = await run([`${H}/x/v.wasm`], { cwd: `${H}/x`, user: 'carol' });
  assert.equal(r.stdout, 'at=3\n', `#1062 and runs: ${out(r)}`);
  r = await detached('throw', 'zig c++ -target wasm32-wasi t.cpp -o t.wasm', `${H}/x`);
  assert.notEqual(r.status, 0, `#1062 carol's throw 1; doesn't compile: ${out(r)}`);
  assert.match(r.stderr, /exceptions disabled/, `#1062 exceptions are off by default for her too: ${out(r)}`);

  console.log("user-translate: carol's zig translate-c (stdio.h, string.h) lands in her own ~/.cache/zig, her b.addTranslateC build prints x=42, her zig c++ links std::vector::at and refuses throw");
}
