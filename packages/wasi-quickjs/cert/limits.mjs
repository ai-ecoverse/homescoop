export default async function (ctx) {
  const { run, assert } = ctx;
  const out = (label, r) => `${label}: rc=${r.status}\n--- stdout\n${String(r.stdout).slice(0, 600)}\n--- stderr\n${String(r.stderr).slice(0, 600)}`;
  const absent = {
    std: ['popen', 'tmpfile', 'urlGet'],
    os: ['exec', 'getpid', 'waitpid', 'pipe', 'kill', 'dup', 'dup2', 'symlink', 'readlink', 'lstat', 'realpath', 'ttyGetWinSize', 'ttySetRaw', 'mkdtemp', 'mkstemp', 'cputime', 'Worker', 'SIGQUIT', 'SIGPIPE', 'SIGALRM', 'SIGUSR1', 'SIGCHLD', 'WNOHANG'],
  };
  const present = {
    std: ['open', 'fdopen', 'loadFile', 'writeFile', 'getenv', 'setenv', 'unsetenv', 'getenviron', 'exit', 'evalScript', 'loadScript', 'strerror', 'in', 'out', 'err'],
    os: ['open', 'close', 'read', 'write', 'seek', 'isatty', 'remove', 'rename', 'readdir', 'stat', 'utimes', 'mkdir', 'getcwd', 'chdir', 'sleep', 'sleepAsync', 'setTimeout', 'clearTimeout', 'setInterval', 'setReadHandler', 'signal', 'now', 'exePath', 'SIGINT', 'SIGTERM'],
  };
  const script = `import * as std from "qjs:std"; import * as os from "qjs:os";
const m = { std, os };
console.log(JSON.stringify({
  platform: os.platform,
  absent: Object.fromEntries(Object.entries(${JSON.stringify(absent)}).map(([k, v]) => [k, v.filter((n) => n in m[k])])),
  missing: Object.fromEntries(Object.entries(${JSON.stringify(present)}).map(([k, v]) => [k, v.filter((n) => !(n in m[k]))])),
}));`;
  let r = await run(['qjs', '-e', script], { cwd: '/home' });
  assert.equal(r.status, 0, out('qjs:std and qjs:os on WASI', r));
  assert.deepEqual(JSON.parse(r.stdout), { platform: 'wasi', absent: { std: [], os: [] }, missing: { std: [], os: [] } }, out('qjs:std and qjs:os on WASI', r));

  r = await run(['qjs', '-c', 'x.js', '-o', 'y'], { cwd: '/home' });
  assert.equal(r.status, 1, out('qjs -c (no standalone executables on WASI)', r));
  assert.match(r.stderr, /^qjs: unknown option '-c'\n/, out('qjs -c', r));
  r = await run(['bash', '-c', 'command -v qjsc; echo "rc=$?"'], { cwd: '/home' });
  assert.equal(r.stdout, 'rc=1\n', out('no qjsc command', r));
  r = await run(['qjs', '-e', 'import * as os from "qjs:os"; const fd = os.open("/tmp/qjs-fd.txt", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o644); const b = new Uint8Array([111, 107, 10]); console.log(os.write(fd, b.buffer, 0, 3), os.close(fd), os.isatty(0), os.isatty(1))'], { cwd: '/home' });
  assert.equal(r.stdout, '3 0 false false\n', out('os.open/write/close/isatty', r));
  r = await run(['qjs', '-e', 'import * as std from "qjs:std"; std.setenv("QJS_X", "1"); console.log(std.getenv("QJS_X"), std.getenv("NOPE"), typeof std.getenviron().PATH)'], { cwd: '/home' });
  assert.equal(r.stdout, '1 undefined string\n', out('std.setenv/getenv/getenviron', r));
  r = await run(['qjs', '--memory-limit', '4096', '-e', 'const a = []; for (;;) a.push(new Array(1e5).fill(1));'], { cwd: '/home' });
  assert.equal(r.status, 1, out('--memory-limit', r));
  assert.match(r.stderr, /^InternalError: out of memory\n/, out('--memory-limit', r));
  r = await run(['qjs', '-e', 'function f(n) { return n ? 1 + f(n - 1) : 0 } try { f(1e7) } catch (e) { console.log(e instanceof RangeError, String(e)) } console.log(f(500))'], { cwd: '/home' });
  assert.equal(r.status, 0, out('deep recursion (0003)', r));
  assert.equal(r.stdout, 'true RangeError: Maximum call stack size exceeded\n500\n', out('deep recursion (0003)', r));
  r = await run(['qjs', '-e', 'try{JSON.parse("[".repeat(5000)+"]".repeat(5000))}catch(e){print("caught",e.name)}'], { cwd: '/home' });
  assert.equal(r.status, 0, out('JSON.parse 5000 deep (0004)', r));
  assert.equal(r.stdout, 'caught RangeError\n', out('JSON.parse 5000 deep (0004)', r));
  const deepJson = `const nest = (n) => { let o = []; for (let i = 0; i < n; i++) o = [o]; return o; };
const rows = {
  parse: () => JSON.parse("[".repeat(1e5) + "]".repeat(1e5)),
  parseObject: () => JSON.parse('{"a":'.repeat(1e5) + "1" + "}".repeat(1e5)),
  stringify: () => JSON.stringify(nest(1e5)),
  stringifyIndent: () => JSON.stringify(nest(1e5), null, 2),
  parse1500: () => JSON.parse("[".repeat(1500) + "]".repeat(1500)),
  reviver1500: () => JSON.parse("[".repeat(1500) + "]".repeat(1500), (k, v) => v),
};
for (const [k, f] of Object.entries(rows)) { try { f(); console.log(k, "returned"); } catch (e) { console.log(k, String(e)); } }`;
  r = await run(['qjs', '-e', deepJson], { cwd: '/home' });
  assert.equal(r.status, 0, out('deep JSON (0004)', r));
  assert.equal(r.stdout, ['parse', 'parseObject', 'stringify', 'stringifyIndent'].map((k) => `${k} RangeError: Maximum call stack size exceeded\n`).join('') + 'parse1500 returned\nreviver1500 RangeError: Maximum call stack size exceeded\n', out('deep JSON (0004)', r));
  const deepRegExp = `const rows = {
  groups: () => new RegExp("(?:".repeat(1e5) + "a" + ")".repeat(1e5)),
  alternatives: () => new RegExp("(?:b|".repeat(1e5) + "a" + ")".repeat(1e5)),
  lookahead: () => new RegExp("(?=".repeat(1e5) + "a" + ")".repeat(1e5)),
  classes: () => new RegExp("[".repeat(1e5) + "a" + "]".repeat(1e5), "v"),
};
for (const [k, f] of Object.entries(rows)) { try { f(); console.log(k, "compiled"); } catch (e) { console.log(k, String(e)); } }`;
  r = await run(['qjs', '-e', deepRegExp], { cwd: '/home' });
  assert.equal(r.status, 0, out('deep regexp (0004)', r));
  assert.equal(r.stdout, ['groups', 'alternatives', 'lookahead', 'classes'].map((k) => `${k} SyntaxError: stack overflow\n`).join(''), out('deep regexp (0004)', r));
  r = await run(['qjs', '-e', 'let o = []; for (let i = 0; i < 1000; i++) o = [o]; const s = JSON.stringify(o); console.log(s.length, JSON.stringify(JSON.parse(s)) === s)'], { cwd: '/home' });
  assert.equal(r.stdout, '2002 true\n', out('JSON nested 1000 deep', r));
  const nested1000 = `let o = {}; for (let i = 0; i < 500; i++) o = { a: [o] };
const s = JSON.stringify(o, null, 1);
let n = 0; const back = JSON.parse(s, (k, v) => (n++, v));
console.log(JSON.stringify(back) === JSON.stringify(o), n);
console.log(new RegExp("(?:".repeat(500) + "a" + ")".repeat(500)).test("a"), new RegExp("[".repeat(1000) + "a" + "]".repeat(1000), "v").test("a"));`;
  r = await run(['qjs', '-e', nested1000], { cwd: '/home' });
  assert.equal(r.status, 0, out('JSON 1000 deep with indent and a reviver, regexp 500 groups and 1000 classes deep', r));
  assert.equal(r.stdout, 'true 1001\ntrue true\n', out('JSON 1000 deep with indent and a reviver, regexp 500 groups and 1000 classes deep', r));
  console.log('limits: qjs:os has no processes, pipes, dup, links, realpath, tty raw mode, temp files, cputime or Worker; std has no popen, tmpfile or urlGet; no -c and no qjsc; --memory-limit and the stack limit throw, for JS calls, deep JSON and deep regexps');
}
