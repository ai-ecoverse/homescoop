const FILES = {
  'build.zig': [
    'const std = @import("std");',
    'pub fn build(b: *std.Build) void {',
    '    const target = b.standardTargetOptions(.{});',
    '    const opts = b.addOptions();',
    '    opts.addOption(bool, "fast", true);',
    '    opts.addOption([]const u8, "greeting", "hi from options");',
    '    const app = b.createModule(.{ .root_source_file = b.path("app.zig"), .target = target });',
    '    app.addOptions("opts", opts);',
    '    b.installArtifact(b.addExecutable(.{ .name = "app", .root_module = app }));',
    '    const long = b.createModule(.{ .root_source_file = b.path("long.zig"), .target = target });',
    '    for (0..1000) |i| long.addIncludePath(b.path(b.fmt("an/include/directory/number/{d}", .{i})));',
    '    const exe = b.addExecutable(.{ .name = "long", .root_module = long });',
    '    b.step("long", "A compile step with more than 30 KB of arguments").dependOn(&b.addInstallArtifact(exe, .{}).step);',
    '}',
    '',
  ].join('\n'),
  'app.zig': 'const std = @import("std");\nconst opts = @import("opts");\npub fn main() void { std.debug.print("{s}, fast={}\\n", .{ opts.greeting, opts.fast }); }\n',
  'long.zig': 'const std = @import("std");\npub fn main() void { std.debug.print("long\\n", .{}); }\n',
};

export default async function (ctx) {
  const { run, write, assert, addUser } = ctx;
  const out = (r) => `rc=${r.status}\n--- stdout\n${r.stdout.slice(-1500)}\n--- stderr\n${r.stderr.slice(-2500)}`;
  const gina = await addUser({ name: 'gina' });
  for (const { who, H, user } of [{ who: 'root', H: '/home/zo' }, { who: 'gina', H: '/home/gina', user: 'gina' }]) {
    const P = `${H}/opt`;
    const sh = (cmd) => run(['bash', '-c', cmd], { cwd: P, user });
    const detached = async (tag, cmd, limitS = 1500) => {
      const start = await sh(`rm -f ../${tag}.rc; bash -c '${cmd} >../${tag}.out 2>../${tag}.err; echo $? > ../${tag}.rc' </dev/null >/dev/null 2>&1 &`);
      assert.equal(start.status, 0, `${tag}: start: ${out(start)}`);
      const t0 = Date.now();
      for (;;) {
        await new Promise((r) => setTimeout(r, 2000));
        const p = await sh(`[ -s ../${tag}.rc ] && { read -r rc < ../${tag}.rc; echo "rc=$rc"; echo ---; cat ../${tag}.out; echo ---; cat ../${tag}.err; }; exit 0`);
        const m = /^rc=(\d+)\n---\n([\s\S]*?)---\n([\s\S]*)$/.exec(p.stdout);
        if (m) {
          console.log(`options: ${who} ${tag} rc ${m[1]} in ${Math.round((Date.now() - t0) / 1000)} s`);
          return { status: Number(m[1]), stdout: m[2], stderr: m[3] };
        }
        assert.ok(Date.now() - t0 < limitS * 1000, `${tag}: no exit within ${limitS} s`);
      }
    };
    for (const [path, text] of Object.entries(FILES)) await write(`${P}/${path}`, text);
    let r = await run(['bash', '-c', user ? `chown -R ${gina.uid}:${gina.gid} ${H} && chmod 755 ${H}` : 'true'], { cwd: '/' });
    assert.equal(r.status, 0, `setup: ${out(r)}`);

    r = await detached('options', 'zig build');
    assert.equal(r.status, 0, `#2818 ${who}: zig build of a project with b.addOptions(), its cache on the root file system: ${out(r)}`);
    r = await sh('zig-out/bin/app.wasm');
    assert.equal(r.stderr, 'hi from options, fast=true\n', `#2818 ${who}: the program imports the options: ${out(r)}`);
    r = await detached('again', 'zig build --summary all');
    assert.equal(r.status, 0, `#2818 ${who}: zig build again: ${out(r)}`);
    assert.match(r.stderr, /options cached/, `#2818 ${who}: finds the options in the cache: ${out(r)}`);

    r = await detached('long', 'zig build long');
    assert.equal(r.status, 0, `#2818 ${who}: a compile step with more than 30 KB of arguments: ${out(r)}`);
    r = await sh('zig-out/bin/long.wasm; stat -c %s .zig-cache/args/*');
    assert.equal(r.stderr, 'long\n', `#2818 ${who}: its program runs: ${out(r)}`);
    assert.match(r.stdout, /^\d+\n$/, `#2818 ${who}: one argument file, no temporary file left: ${out(r)}`);
    assert.ok(Number(r.stdout) > 30 * 1024, `#2818 ${who}: with more than 30 KB: ${out(r)}`);

    r = await sh('rm -r .zig-cache zig-out');
    assert.equal(r.status, 0, out(r));
    r = await detached('pair', '{ for i in 1 2; do (zig build install long; echo "build $i rc=$?") & done; wait; }');
    assert.deepEqual(r.stdout.trim().split('\n').sort(), ['build 1 rc=0', 'build 2 rc=0'], `#2818 ${who}: two concurrent builds sharing one cache: ${out(r)}`);
    r = await sh('zig-out/bin/app.wasm; zig-out/bin/long.wasm; basename -a .zig-cache/o/*/options.zig; stat -c %s .zig-cache/args/*; ls -A .zig-cache/tmp');
    assert.equal(r.stderr, 'hi from options, fast=true\nlong\n', `#2818 ${who}: both programs run: ${out(r)}`);
    assert.match(r.stdout, /^options\.zig\n\d+\n$/, `#2818 ${who}: one options.zig and one argument file, no temporary files left: ${out(r)}`);
  }
  console.log('options: b.addOptions(), a compile step with more than 30 KB of arguments and two concurrent builds in one cache, as root and gina');
}
