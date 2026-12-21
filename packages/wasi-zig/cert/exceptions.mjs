export default async function (ctx) {
  const { run, write, assert } = ctx;
  const R = '/home/ze';
  await write('home/ze/try.cpp', 'int main() { try { } catch (...) { } return 0; }\n');
  await write('home/ze/t.cpp', 'int main() { throw 1; }\n');
  await write('home/ze/big.cpp', '#include <cstdint>\n#include <cstdio>\nint main() { std::printf("before\\n"); std::fflush(stdout); char *p = new char[SIZE_MAX - 64]; std::printf("%p\\n", (void *)p); return 0; }\n');
  await write('home/ze/small.cpp', '#include <cstdio>\nint main() { std::printf("before\\n"); std::fflush(stdout); char *p = new char[64]; std::printf("%p\\n", (void *)p); return 0; }\n');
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
        console.log(`exceptions: ${tag} rc ${m[1]} in ${Math.round((Date.now() - t0) / 1000)} s`);
        return { status: Number(m[1]), stdout: m[2], stderr: m[3] };
      }
      assert.ok(Date.now() - t0 < limitS * 1000, `${tag}: no exit within ${limitS} s`);
    }
  };

  let r = await detached('try', 'zig c++ -target wasm32-wasi try.cpp -o try.wasm', R);
  assert.notEqual(r.status, 0, `0027 try in user code doesn't compile under the -fno-exceptions default: ${out(r)}`);
  assert.match(r.stderr, /cannot use 'try' with exceptions disabled/, `0027 clang says why try is refused: ${out(r)}`);

  r = await detached('fexc', 'zig c++ -target wasm32-wasi -fexceptions t.cpp -o t.wasm', R);
  assert.notEqual(r.status, 0, `0027 an explicit -fexceptions wins over the default, and throw 1; fails: ${out(r)}`);
  assert.doesNotMatch(r.stderr, /exceptions disabled/, `0027 with -fexceptions, throw compiles: ${out(r)}`);
  assert.match(r.stderr, /undefined symbol: __cxa_throw/, `0027 and fails to link, the wasm32-wasi libc++abi has no __cxa_throw: ${out(r)}`);
  r = await detached('fexcoff', 'zig c++ -target wasm32-wasi -fexceptions -fno-exceptions t.cpp -o t.wasm', R);
  console.log(`exceptions: control: -fexceptions -fno-exceptions (the last flag wins) rc ${r.status}, ${/exceptions disabled/.test(r.stderr) ? 'a compile error' : /__cxa_throw/.test(r.stderr) ? 'a link error' : 'neither'}`);

  r = await detached('new0', 'zig c++ -target wasm32-wasi -O0 big.cpp -o big0.wasm', R);
  assert.equal(r.status, 0, `a new[] that can't be satisfied compiles: ${out(r)}`);
  r = await run([`${R}/big0.wasm`], { cwd: R });
  assert.equal(r.status, 134, `the failed new[] aborts (SIGABRT, 134), as libc++ built without exceptions does: ${out(r)}`);
  assert.equal(r.stdout, 'before\n', `after what came before, with no pointer printed: ${out(r)}`);
  r = await detached('newok', 'zig c++ -target wasm32-wasi -O0 small.cpp -o small.wasm', R);
  assert.equal(r.status, 0, `control: the same program with a new[] that can be satisfied compiles: ${out(r)}`);
  r = await run([`${R}/small.wasm`], { cwd: R });
  assert.equal(r.status, 0, `control: and exits 0, so the 134 above is the failed allocation: ${out(r)}`);
  assert.match(r.stdout, /^before\n0x[0-9a-f]+\n$/, `control: printing the pointer: ${out(r)}`);

  console.log("exceptions: try doesn't compile, -fexceptions makes throw fail to link on __cxa_throw, a failed new[] aborts with 134");
}
