const C = (k) => `#include <stdio.h>\n#include <stdlib.h>\n#include <string.h>\n` +
  Array.from({ length: 120 }, (_, i) => `static int f${i}(int x) { char b[64]; snprintf(b, sizeof b, "%d-${k}-${i}", x); return (int)strlen(b) * ${i + 1} + x; }`).join('\n') +
  `\nint main(void) { long t = 0; ${Array.from({ length: 120 }, (_, i) => `t += f${i}(${i});`).join(' ')} printf("%ld\\n", t); return 0; }\n`;
const BIG = Array.from({ length: 1500 }, (_, i) => `struct s${i} { int a; long b; char c[${(i % 7) + 1}]; };\n#define K${i} (${i} * 3 + 1)\nint g${i}(int x) { struct s${i} v = { x, (long)x * ${i + 1}, { 0 } }; v.c[0] = (char)(x + ${i % 100}); return (int)(v.a + v.b + v.c[0]) ^ K${i}; }\n`).join('');
const ZIG = (k) => 'const std = @import("std");\n' +
  Array.from({ length: 80 }, (_, i) => `fn g${i}(x: u64) u64 { var s: u64 = x; var i: u64 = 0; while (i < ${i + 10}) : (i += 1) s = s *% ${31 + k} +% i; return s; }`).join('\n') +
  `\npub fn main() void { var t: u64 = 0; ${Array.from({ length: 80 }, (_, i) => `t +%= g${i}(${i});`).join(' ')} std.debug.print("{d}\\n", .{t}); }\n`;

export default async function (ctx) {
  const { run, write, assert } = ctx;
  const R = '/home/zh';
  const sh = (s) => run(['bash', '-c', s], { cwd: R });
  const initialMiB = Number(process.env.ZIG_INITIAL_MIB || 96);
  let traps = 0;
  let heap = 0;
  let mem = 0;
  for (let round = 1; round <= 3; round++) {
    for (let k = 0; k < 4; k++) await write(`home/zh/c${k}.c`, C(round * 10 + k));
    await write('home/zh/z.zig', ZIG(round));
    const jobs = [...[0, 1, 2, 3].map((k) => [`c${k}`, `zig cc -target wasm32-wasi -O2 c${k}.c -o c${k}.wasm`]), ['z', 'zig build-exe z.zig -target wasm32-wasi -OReleaseFast']];
    const start = await sh(`rm -f *.rc *.peak; ${jobs.map(([t, cmd]) => `bash -c 'SLICC_WASM_BACKTRACE=1 HOMESCOOP_WASM_PEAK=${R}/${t}.peak ${cmd} >${t}.out 2>${t}.err; echo $? > ${t}.rc' </dev/null >/dev/null 2>&1 &`).join(' ')}`);
    assert.equal(start.status, 0, start.stderr);
    const t0 = Date.now();
    for (;;) {
      await new Promise((r) => setTimeout(r, 2000));
      const p = await sh('n=0; for f in c0 c1 c2 c3 z; do [ -s $f.rc ] && n=$((n+1)); done; echo $n');
      if (p.stdout.trim() === '5') break;
      assert.ok(Date.now() - t0 < 1500000, `round ${round}: the builds finish within 25 min`);
    }
    for (const [t] of jobs) {
      const r = await sh(`read -r rc < ${t}.rc; tr=0; while IFS= read -r l; do case $l in *"wasm trap"*) tr=$((tr+1));; esac; done < ${t}.err; pk=; [ -s ${t}.peak ] && read -r pk < ${t}.peak; echo "rc=$rc traps=$tr peak=$pk"; [ $rc = 0 ] || tail -5 ${t}.err`);
      const m = /rc=(\d+) traps=(\d+) peak=(\d*) ?(\d*)/.exec(r.stdout) ?? [];
      traps += Number(m[2] ?? 1);
      heap = Math.max(heap, Number(m[3] || 0));
      mem = Math.max(mem, Number(m[4] || 0));
      assert.equal(Number(m[1]), 0, `round ${round}: ${t}: ${r.stdout}`);
    }
    console.log(`heap: round ${round} in ${Math.round((Date.now() - t0) / 1000)} s`);
  }
  await write('home/zh/io.h', '#include <stdio.h>\n');
  await write('home/zh/ci.zig', 'const c = @import("io.zig");\npub fn main() void { _ = c.printf("ci\\n"); }\n');
  await sh(`rm -f ci.rc; bash -c 'SLICC_WASM_BACKTRACE=1 HOMESCOOP_WASM_PEAK=${R}/ci.peak zig translate-c -lc -target wasm32-wasi io.h >io.zig 2>ci.err && zig build-exe ci.zig -lc -target wasm32-wasi >ci.out 2>>ci.err; echo $? > ci.rc' </dev/null >/dev/null 2>&1 &`);
  const t1 = Date.now();
  for (;;) {
    await new Promise((r) => setTimeout(r, 2000));
    if ((await sh('[ -s ci.rc ] && echo y')).stdout.trim() === 'y') break;
    assert.ok(Date.now() - t1 < 1500000, 'translate-c and the build that imports it finish within 25 min');
  }
  {
    const r = await sh('read -r rc < ci.rc; tr=0; while IFS= read -r l; do case $l in *"wasm trap"*) tr=$((tr+1));; esac; done < ci.err; pk=; [ -s ci.peak ] && read -r pk < ci.peak; echo "rc=$rc traps=$tr peak=$pk"; [ $rc = 0 ] || tail -5 ci.err');
    const m = /rc=(\d+) traps=(\d+) peak=(\d*) ?(\d*)/.exec(r.stdout) ?? [];
    traps += Number(m[2] ?? 1);
    heap = Math.max(heap, Number(m[3] || 0));
    mem = Math.max(mem, Number(m[4] || 0));
    assert.equal(Number(m[1]), 0, `translate-c and the build that imports it: ${r.stdout}`);
    console.log(`heap: cold translate-c, then a build that imports it, in ${Math.round((Date.now() - t1) / 1000)} s, malloc peak ${Math.round(Number(m[3] || 0) / 1048576)} MiB`);
  }
  await write('home/zh/big.c', BIG);
  const big = {};
  const bigJobs = [
    ['bigtc', `HOME=${R}/bighome ZIG_GLOBAL_CACHE_DIR=${R}/bighome/.cache/zig zig translate-c -target wasm32-wasi big.c`],
    ['bigcc', 'zig cc -target wasm32-wasi -O2 -c big.c -o big.o'],
  ];
  for (const [t, cmd] of bigJobs) {
    await sh(`rm -f ${t}.rc; bash -c 'SLICC_WASM_BACKTRACE=1 HOMESCOOP_WASM_PEAK=${R}/${t}.peak ${cmd} >${t}.out 2>${t}.err; echo $? > ${t}.rc' </dev/null >/dev/null 2>&1 &`);
    const t2 = Date.now();
    for (;;) {
      await new Promise((r) => setTimeout(r, 2000));
      if ((await sh(`[ -s ${t}.rc ] && echo y`)).stdout.trim() === 'y') break;
      assert.ok(Date.now() - t2 < 1500000, `${t}: finishes within 25 min`);
    }
    const r = await sh(`read -r rc < ${t}.rc; tr=0; while IFS= read -r l; do case $l in *"wasm trap"*) tr=$((tr+1));; esac; done < ${t}.err; pk=; [ -s ${t}.peak ] && read -r pk < ${t}.peak; echo "rc=$rc traps=$tr peak=$pk"; [ $rc = 0 ] || tail -5 ${t}.err`);
    const m = /rc=(\d+) traps=(\d+) peak=(\d*) ?(\d*)/.exec(r.stdout) ?? [];
    big[t] = { rc: Number(m[1]), traps: Number(m[2] ?? 1), heap: Number(m[3] || 0), mem: Number(m[4] || 0), s: Math.round((Date.now() - t2) / 1000) };
    console.log(`heap: ${t} (a ${BIG.length}-byte C file) in ${big[t].s} s: rc ${big[t].rc}, ${big[t].traps} traps, malloc peak ${Math.round(big[t].heap / 1048576)} MiB (${big[t].heap > initialMiB * 1048576 ? 'above' : 'within'} the ${initialMiB} MiB initial heap), memory ${Math.round(big[t].mem / 1048576)} MiB`);
    assert.equal(big[t].rc, 0, `${t}: ${r.stdout}`);
    assert.equal(big[t].traps, 0, `${t}: no wasm trap`);
    assert.ok(big[t].heap > 4194304, `${t}: the wrapped malloc family grew past 4 MiB in this zig and recorded it (${big[t].heap} bytes)`);
  }
  const tc = (await ctx.read('home/zh/bigtc.out')) ?? '';
  assert.match(tc, /pub export fn g1499\(/, 'bigtc: translate-c translated the last function');
  assert.match(tc, /pub const struct_s1499 = extern struct/, 'bigtc: and the last struct');
  assert.match(tc, /pub const K1499 = /, 'bigtc: and the last macro');
  const cold = await sh(`shopt -s nullglob; n=0; for f in ${R}/bighome/.cache/zig/o/*; do n=$((n+1)); done; echo $n`);
  assert.ok(Number(cold.stdout.trim()) > 0, `bigtc: built its translate-c tool in a cold cache (${R}/bighome/.cache/zig), the JIT build in this zig: ${cold.stdout}`);
  const obj = await ctx.readBytes('home/zh/big.o');
  assert.ok(obj && obj.subarray(0, 4).toString('latin1') === '\0asm', 'bigcc: zig cc -c wrote a wasm object');
  const run1 = await sh('./c0.wasm && ./z.wasm && ./ci.wasm');
  assert.equal(run1.status, 0, run1.stderr);
  console.log(`heap: 3 × (4 zig cc -O2 + zig build-exe -OReleaseFast) and a cold translate-c: ${traps} traps, malloc peak ${Math.round(heap / 1048576)} MiB, memory at exit ${Math.round(mem / 1048576)} MiB`);
  assert.equal(traps, 0, 'no wasm trap in 17 zig runs');
  assert.ok(heap > 0 && heap <= initialMiB * 1048576, `malloc's highest block stays within the ${initialMiB} MiB initial heap (${heap} bytes)`);
}
