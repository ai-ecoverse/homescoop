const std = @import("std");
const prebuilt = @import("prebuilt");
const Cache = std.Build.Cache;
const File = Cache.Manifest.File;
const Io = std.Io;

pub fn main(init: std.process.Init) !void {
    const arena = init.arena.allocator();
    const io = init.io;
    const args = try init.minimal.args.toSlice(arena);
    const cwd: Io.Dir = .cwd();
    const lib_path = args[2];
    const lib: Cache.Directory = .{ .path = lib_path, .handle = try cwd.openDir(io, lib_path, .{}) };
    const scratch = try cwd.createDirPathOpen(io, args[3], .{});
    const cwd_path = try std.zig.getResolvedCwd(io, arena);
    var stdout_buffer: [4096]u8 = undefined;
    var stdout = Io.File.stdout().writer(io, &stdout_buffer);
    const w = &stdout.interface;
    if (std.mem.eql(u8, args[1], "digest")) {
        const list = try lib.handle.readFileAlloc(io, args[4], arena, .limited(1 << 20));
        const files = list[std.mem.findScalar(u8, list, '\n').? + 1 ..];
        try w.print("{s}\n", .{&try prebuilt.digest(arena, io, lib, scratch, cwd_path, args[5], files)});
        return w.flush();
    }
    const root = args[4];
    const tool = args[5];
    const version = args[6];
    var found: ?[]const []const u8 = null;
    const manifests = try cwd.openDir(io, args[7], .{ .iterate = true });
    var it = manifests.iterate();
    while (try it.next(io)) |entry| {
        const contents = try manifests.readFileAlloc(io, entry.name, arena, .limited(1 << 26));
        const paths = try libPaths(arena, contents);
        for (paths) |p| if (std.mem.eql(u8, p, root)) {
            if (found != null) return error.SeveralManifests;
            found = paths;
        };
    }
    var files: std.ArrayList(u8) = .empty;
    try files.print(arena, "{s}\n", .{tool});
    for (found orelse return error.NoManifest) |p| try files.print(arena, "{s}\n", .{p});
    const hex = try prebuilt.digest(arena, io, lib, scratch, cwd_path, version, files.items);
    try w.print("{s}\n{s}", .{ &hex, files.items });
    try w.flush();
}

fn libPaths(arena: std.mem.Allocator, contents: []const u8) ![]const []const u8 {
    const zig_lib = @backingInt(std.zig.Server.Message.PathPrefix.zig_lib);
    var paths: std.ArrayList([]const u8) = .empty;
    var off: usize = 0;
    while (off + 1 < contents.len) {
        const file_off: File.Offset = @fromBackingInt(@as(u32, @intCast(off)));
        const file = try file_off.getFallibleConst(contents);
        const path = try file_off.pathFallible(contents);
        if (file.flags.prefix == zig_lib) try paths.append(arena, path);
        off += File.sizeOf(path.len);
    }
    std.mem.sort([]const u8, paths.items, {}, struct {
        fn lessThan(_: void, a: []const u8, b: []const u8) bool {
            return std.mem.lessThan(u8, a, b);
        }
    }.lessThan);
    return paths.items;
}
