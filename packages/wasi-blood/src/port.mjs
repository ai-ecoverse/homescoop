// Makes Blood treat wasm32-wasip1 as the POSIX host slicc-kernel is:
//   node port.mjs [--std] <blood source dir>
//
// Blood compiles for wasm32-wasip1, but its std and driver assume that a
// program there has standard output and no more: arguments and environment are
// not there, paths, listing, locks and child processes answer ENOSYS before
// they reach libc. posix.c and program.c supply those calls, so the guards go.
//
// The compiler is built from a tree with all changes. --std changes std/ only:
// the std-store that users get is sealed from that.
//
// A script and not a patch: Blood releases several times a week and moves
// lines about. Every rule has to match, so a guard that upstream renames
// fails the build.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const stdOnly = process.argv[2] === "--std";
const root = process.argv[stdOnly ? 3 : 2];
if (!root) throw new Error("usage: node port.mjs [--std] <blood source dir>");

function edit(file, change) {
  if (stdOnly && !file.startsWith("std/")) return;
  const path = join(root, file);
  const before = readFileSync(path, "utf8");
  const after = change(before);
  if (after === before) throw new Error(`port: nothing to change in ${file}`);
  writeFileSync(path, after);
}
function replace(file, ...pairs) {
  edit(file, (text) => pairs.reduce((t, [from, to, times = 1]) => {
    const found = t.split(from).length - 1;
    if (found !== times) throw new Error(`port: ${file}: ${found} of ${times} × ${from}`);
    return t.replaceAll(from, () => to);
  }, text));
}

// std reads argv and environ as arrays of 64-bit pointers on every target.
replace("std/rt/args.blood",
  ["rt_load_u64(argv, 0u64)", "rt_load_cptr(argv, 0u64)"],
  ["rt_load_u64(argv, (index + 1u64) * 8u64)", "rt_load_cptr(argv, index + 1u64)"],
  ["rt_load_u64(env, i * 8u64)", "rt_load_cptr(env, i)", 2],
  ["/// `env`'s `index`th entry, walking the array to its terminator.\n", `/// The pointer in slot \`index\` of the C pointer array at \`base\`: 4 bytes wide on wasm32.
@overflow(trap)
priv fn rt_load_cptr(base: u64, index: u64) -> u64 {
    if std.os.target() is .Wasm {
        let at: u64 = index * 4u64
        rt_load_u16_le(base, at).to_u64() | (rt_load_u16_le(base, at + 2u64).to_u64() << 16u64)
    } else {
        rt_load_u64(base, index * 8u64)
    }
}

/// \`env\`'s \`index\`th entry, walking the array to its terminator.
`]);
replace("std/rt/guard.blood", ["rt_load_u64(env, i << 3u64)", "rt_load_cptr(env, i)"]);
// program.o, from program.c and posix.c, is the first object of every program.
replace("compiler/drive_core/toolchain/link_exec.blood",
  ["let argv = if wasm { link_wasm_argv(linked, eff_inputs, exec_rsp, exec_out) }", `let argv = if wasm { wasi_program_argv(target, move link_wasm_argv(linked, eff_inputs, exec_rsp, exec_out)) }`],
  ["priv fn link_cc_command(", `/// \`argv\` with the program object beside this compiler as the first input, for a WASI module.
priv fn wasi_program_argv(target: Target, move argv: Vec<str>) -> Vec<str> needs { std.os.Libc } {
    if !(target.os() is compiler.TargetOsKind.Wasi) { return argv }
    let own = std.os.self_path() ?? return argv
    let out: Vec<str> = ["\${path_parent_dir(own)}/program.o"]
    for a in argv { out.push(a.clone()) }
    out
}

priv fn link_cc_command(`]);

// A wasm test runner says by exit code what others write into a file: see
// program.c. A bare exit(0) in a test is still told from a pass.
replace("compiler/runner/test_exec.blood",
  ["    let exit_code = match o.status {\n        .Code { code: 0 } => match completion {", `    if wasm_test_exit(o.status, 78) {
        return .Pass { elapsed_ms, stdout: o.stdout.clone(), stderr: o.stderr.clone() }
    }
    if wasm_test_exit(o.status, 77) {
        return .Skipped { reason: o.stderr.clone(), elapsed_ms, case_index: 0 }
    }
    let exit_code = match o.status {
        .Code { code: 0 } => match completion {`],
  ["/// Attach a fresh per-invocation out-of-band sentinel path", `/// Whether a wasm test runner left with \`want\`.
pub fn wasm_test_exit(status: std.sys.Exit, want: u8) -> bool {
    if !(std.os.target() is .Wasm) { return false }
    match status {
        .Code { code } => code == want
        _ => false
    }
}

/// Attach a fresh per-invocation out-of-band sentinel path`]);
replace("compiler/llvm/llvm_body.blood",
  ["let emit_skip = c.check_mode is .Skip && !target_is_wasm(c.target)", "let emit_skip = c.check_mode is .Skip && !(c.target is LlvmTarget.Wasm32Unknown)"]);
replace("compiler/llvm/llvm_unit.blood",
  ["if native_checks && !target_is_wasm(target) && unit_name_is_test_skip", "if native_checks && !(target is LlvmTarget.Wasm32Unknown) && unit_name_is_test_skip"]);
replace("compiler/drive/test_run/exec/batch.blood",
  ["(row.status is .Code { code: 0 }) && completion is .Returned {",
    "(((row.status is .Code { code: 0 }) && completion is .Returned) || blood.runner.wasm_test_exit(row.status, 78)) {"]);

// These C bindings exist on Linux and macOS only, as far as Blood knows.
for (const file of [
  "std/os.blood", "std/os/fd.blood", "std/os/net.blood", "std/os/poll.blood", "std/os/unix.blood",
  "std/perf.blood", "std/sys/net.blood",
  "compiler/dev/cases.blood", "compiler/dev/worker.blood", "compiler/dev/wx.blood",
  "compiler/drive_core/host.blood", "compiler/emit/libllvm/os.blood",
]) edit(file, (t) => t.replaceAll('@target(os: "linux", os: "macos")', '@target(os: "linux", os: "macos", os: "wasm")'));
edit("std/sys/process.blood", (t) => {
  const from = t.indexOf("pub shareable extern service std.sys.ProcSys {");
  const to = t.indexOf("\n}\n", from);
  if (from < 0) throw new Error("port: std/sys/process.blood has no ProcSys");
  return t.slice(0, from) + t.slice(from, to)
    .replaceAll('@target(os = "linux", os = "macos")', '@target(os = "linux", os = "macos", os = "wasm")')
    .replace('@target(os = "macos")\n    fn actions_dir', '@target(os = "macos", os = "wasm")\n    fn actions_dir') + t.slice(to);
});

// Files in which a wasm host is a POSIX host throughout.
for (const file of [
  "std/os/fd/cpath.blood", "std/os/fd/dir.blood", "std/os/fd/paths.blood",
  "std/sys/process.blood", "std/sys/process/spawn.blood", "std/sys/process/capture.blood",
  "std/sys/process/capture/drain.blood", "std/sys/process/capture/io_helpers.blood",
  "std/sys/process/capture/pipe_io.blood", "std/sys/process/capture/read_pipe.blood", "std/sys/read_pipe.blood",
  "compiler/drive/cache/objs_lease.blood", "compiler/drive/cache/safe_fs.blood",
  "compiler/drive/cache/scan_remove.blood", "compiler/drive/cache/target_dir.blood",
  "compiler/drive/cache/ws_prune.blood", "compiler/drive/checkout_fs.blood", "compiler/drive/cli/new.blood",
  "compiler/drive/span_apply.blood", "compiler/drive/std_sysroot/local_std.blood",
  "compiler/drive/std_sysroot/publish.blood", "compiler/drive/std_sysroot/seal.blood",
  "compiler/drive/test_run/exec/lock.blood", "compiler/drive/test_run/log.blood",
  "compiler/drive/test_run/timings.blood", "compiler/drive/test_run/witnesses.blood",
  "compiler/drive_core/io.blood", "compiler/drive_core/paths.blood",
  "compiler/drive_core/toolchain/host_tool.blood", "compiler/drive_core/toolchain/link_exec.blood",
  "compiler/drive_core/toolchain/link_publish.blood", "compiler/drive_core/workspace/discovery_cache.blood",
  "compiler/drive_core/workspace/native_link.blood", "compiler/drive_core/workspace/pkg_mount.blood",
  "compiler/emit/cc.blood", "compiler/emit/cc/objcache.blood", "compiler/emit/object_receipt.blood",
  "compiler/host/confined_fs.blood", "compiler/query/cache/std_proofs.blood",
]) {
  edit(file, (t) => t.replaceAll("std.os.target() is .Windows | .Wasm", "std.os.target() is .Windows")
    .replaceAll("std.os.target() is .Windows || std.os.target() is .Wasm", "std.os.target() is .Windows")
    .replaceAll("std.os.target() is .Wasm", "false"));
}

// The private directory in /tmp for the lock that blood pkg add, remove and lock
// and blood rewrite --to take on a project.
replace("compiler/dev/worker.blood",
  ['if std.os.target() is .Windows | .Wasm {\n        fail Fallback { reason: "POSIX private directory required" }',
    'if std.os.target() is .Windows {\n        fail Fallback { reason: "POSIX private directory required" }'],
  ['if std.os.target() is .Windows | .Wasm {\n        fail Fallback { reason: "POSIX worker directory required" }',
    'if std.os.target() is .Windows {\n        fail Fallback { reason: "POSIX worker directory required" }', 2]);

// Packages that package.lock names and the cache lacks are fetched on the way.
replace("compiler/drive/packages/graph_dispatch.blood",
  ["    if std.os.target() is .Wasm { return .Ok(false) }\n    let clean_root", "    let clean_root"]);

// Calls where wasm follows macOS, whose constants std gives it, or Linux.
replace("std/os/fd.blood",
  ['@target(os: "macos") fn getdirentries', '@target(os: "macos", os: "wasm") fn getdirentries'],
  ['= "__getdirentries64"', '= "blood_host_getdirentries"']);
replace("std/os/fd/dirent.blood",
  ["if std.os.target() is .MacOs {\n                        std.os.FdAtSys.getdirentries",
    "if std.os.target() is .MacOs | .Wasm {\n                        std.os.FdAtSys.getdirentries"]);
replace("std/sys/process/linux_chdir.blood",
  ["if std.os.target() is .MacOs {\n        return try { std.sys.ProcSys.actions_dir",
    "if std.os.target() is .MacOs | .Wasm {\n        return try { std.sys.ProcSys.actions_dir"]);
replace("std/sys/fs/physical_path.blood",
  ["if std.os.linux() {\n        physical_path_linux(path)?", "if std.os.target() is .Linux | .Wasm {\n        physical_path_linux(path)?"]);
replace("std/sys/fs/os.blood",
  // the program's own path
  ['@target(os = "macos") fn exec_path', '@target(os = "macos", os = "wasm") fn exec_path'],
  ['= "_NSGetExecutablePath"', '= "blood_host_executable_path"'],
  ["if std.os.target() is .MacOs {\n        let b: std.os.SelfBuf", "if std.os.target() is .MacOs | .Wasm {\n        let b: std.os.SelfBuf"],
  // a rename that refuses a name in use
  ['@target(os: "macos") fn renameatx_np_sys', '@target(os: "macos", os: "wasm") fn renameatx_np_sys'],
  ['= "renameatx_np"', '= "blood_host_renameatx"'],
  ["    } else if std.os.target() is .MacOs {\n        provide { std.os.ExchangeSys } {",
    "    } else if std.os.target() is .MacOs | .Wasm {\n        provide { std.os.ExchangeSys } {"],
  ["    if std.os.target() is .Linux | .MacOs {\n        try {\n            std.os.unix_rename_at_flags(",
    "    if std.os.target() is .Linux | .MacOs | .Wasm {\n        try {\n            std.os.unix_rename_at_flags("],
  // getpid, which keeps temporary names of two processes apart
  ["if std.os.target() is .Wasm {\n        0u32\n", "if false {\n        0u32\n"],
  // flock
  ["if std.os.target() is .Wasm {\n        fail std.os.Errno { code: std.os.ENOSYS }\n    };\n    let raw: i32 = fd.borrow().raw_fd();\n    match mode",
    "let raw: i32 = fd.borrow().raw_fd();\n    match mode"]);
replace("std/os/unix.blood",
  ["if std.os.target() is .Linux | .MacOs {\n        .Some(provide { UnixSys } { UnixSys.geteuid() })",
    "if std.os.target() is .Linux | .MacOs | .Wasm {\n        .Some(provide { UnixSys } { UnixSys.geteuid() })"]);
// kqueue is how std waits for a child's output on macOS, and here.
replace("std/os/poll.blood",
  ['@target(os: "macos")\npub shareable extern service std.os.KqueueSys', '@target(os: "macos", os: "wasm")\npub shareable extern service std.os.KqueueSys'],
  ['= "kqueue"', '= "blood_host_kqueue"'], ['= "kevent64"', '= "blood_host_kevent64"', 3]);
edit("std/sys/poll/backend.blood", (t) => t.replaceAll("std.os.target() is .MacOs)", "std.os.target() is .MacOs | .Wasm)")
  .replaceAll("std.os.target() is .MacOs {", "std.os.target() is .MacOs | .Wasm {"));
console.log(`port${stdOnly ? " --std" : ""}: PASS`);
