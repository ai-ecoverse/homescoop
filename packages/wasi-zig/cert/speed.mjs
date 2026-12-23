const HELLO = (n) => `const std = @import("std");\npub fn main() void { std.debug.print("hello ${n}\\n", .{}); }\n`;
const LARGE = (n) => `const std = @import("std");
const Item = struct { name: []const u8, tags: []const []const u8, size: u64, ratio: f64 };
const Report = struct { round: u32, items: []const Item };
const text =
    \\\\{"round":${n},"items":[
    \\\\{"name":"alpha","tags":["a","b"],"size":4096,"ratio":0.25},
    \\\\{"name":"beta","tags":[],"size":77,"ratio":1.5},
    \\\\{"name":"gamma","tags":["c"],"size":1048576,"ratio":3.125}]}
;
fn bySize(_: void, a: Item, b: Item) bool {
    return a.size < b.size;
}
pub fn main(init: std.process.Init) !void {
    const arena = init.arena.allocator();
    const report = try std.json.parseFromSliceLeaky(Report, arena, text, .{});
    const items = try arena.dupe(Item, report.items);
    std.mem.sort(Item, items, {}, bySize);
    var seen = std.StringHashMap(u64).init(arena);
    for (items) |item| for (item.tags) |tag| try seen.put(tag, item.size);
    const again = try std.json.Stringify.valueAlloc(arena, Report{ .round = report.round, .items = items }, .{ .whitespace = .indent_2 });
    var sha: [32]u8 = undefined;
    std.crypto.hash.sha2.Sha256.hash(again, &sha, .{});
    var blake: [32]u8 = undefined;
    std.crypto.hash.Blake3.hash(again, &blake, .{});
    const pair = try std.crypto.sign.Ed25519.KeyPair.generateDeterministic(sha);
    const signature = try pair.sign(again, null);
    try signature.verify(again, pair.public_key);
    const ratio = try std.fmt.parseFloat(f64, "2.5e3");
    std.debug.print("round {d} smallest {s} tags {d} bytes {d} ratio {d:.2} signature {x}\\n", .{ report.round, items[0].name, seen.count(), again.len, ratio, signature.toBytes() });
}
`;
const JOBS = [
  ['hello, Debug', HELLO, '-ODebug'],
  ['hello, ReleaseSmall', HELLO, '-OReleaseSmall'],
  ['large, Debug', LARGE, '-ODebug'],
  ['large, ReleaseSafe', LARGE, '-OReleaseSafe'],
  ['large, ReleaseFast', LARGE, '-OReleaseFast'],
];

export default async function (ctx) {
  const { run, write, assert, readBytes } = ctx;
  const R = '/home/zs';
  const out = (r) => `rc=${r.status}\n--- stdout\n${r.stdout.slice(-1500)}\n--- stderr\n${r.stderr.slice(-2500)}`;
  const version = (await run(['zig', 'version'], { cwd: '/home' })).stdout.trim();
  const rows = [];
  for (const [name, source, mode] of JOBS) {
    const times = [];
    let size = 0;
    for (let n = 0; n < 4; n++) {
      await write(`home/zs/p.zig`, source(n));
      const t0 = performance.now();
      const r = await run(['zig', 'build-exe', 'p.zig', '-target', 'wasm32-wasi', mode], { cwd: R });
      times.push((performance.now() - t0) / 1000);
      assert.equal(r.status, 0, `${name}: ${out(r)}`);
      size = (await readBytes('home/zs/p.wasm'))?.length ?? 0;
      const p = await run([`${R}/p.wasm`], { cwd: R });
      assert.equal(p.status, 0, `${name}: the program runs: ${out(p)}`);
      assert.match(p.stderr, source === HELLO ? new RegExp(`^hello ${n}\\n$`) : new RegExp(`^round ${n} smallest beta tags 3 bytes \\d+ ratio 2500\\.00 signature [0-9a-f]{128}\\n$`), `${name}: ${out(p)}`);
    }
    const [first, ...rest] = times;
    rest.sort((a, b) => a - b);
    rows.push({ name, first, median: rest[1], size });
    console.log(`speed: zig ${version}: ${name}: first ${first.toFixed(1)} s, then ${rest[1].toFixed(1)} s (median of 3, ${rest[0].toFixed(1)} to ${rest[2].toFixed(1)}), ${size} bytes`);
  }

  await write('home/zs/new.zig', 'const std = @import("std");\nconst Color = enum(u8) { red = 3, blue = 9 };\npub fn main() void { std.debug.print("{d}\\n", .{@backingInt(Color.blue)}); }\n');
  let r = await run(['zig', 'build-exe', 'new.zig', '-target', 'wasm32-wasi'], { cwd: R });
  assert.equal(r.status, 0, `Zig 0.17's @backingInt compiles: ${out(r)}`);
  r = await run([`${R}/new.wasm`], { cwd: R });
  assert.equal(r.stderr, '9\n', out(r));
}
