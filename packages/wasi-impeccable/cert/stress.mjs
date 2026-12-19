import { readFileSync } from 'node:fs';
/**
 * homescoop#1287's stress row for impeccable (0.1.15-5): `impeccable detect`
 * over a 600-file site, 6 times, with SLICC_WASM_BACKTRACE=1. Since 0.1.15-6
 * (homescoop#1363) each detect runs detached, and the spec polls it with
 * short `run`s (one a second, each reading VmSize once), so no harness call
 * comes near its 120 s limit on a slow runner and no busy loop competes with
 * detect's threads. Its scanners
 * run on threads, allocating while the shared memory grows: V8 could trap a
 * memset into a fresh block (stale per-thread memory length,
 * slicc-kernel#1172). 0002 (the allocator refresh) and the initial heap
 * (recipe.yaml wasm) must give 0 traps. Each round also records the wasm
 * memory size (VmSize from /proc/<pid>/status, polled with bash builtins).
 */
const PAGE = (i) => `<!doctype html>
<html><head><style>
body { font-family: Inter, Arial, sans-serif; color: #000; background: #fff; }
.hero${i} { background: linear-gradient(135deg, #667eea, #764ba2); }
${Array.from({ length: 40 }, (_, j) => `.c${i}-${j} { color: #${(i * 7919 + j * 104729).toString(16).padStart(6, '0').slice(-6)}; margin: ${j}px; }`).join('\n')}
</style></head><body>
<div class="hero${i}"><h1>Page ${i}</h1><p style="color:#999">gray on purple</p></div>
${Array.from({ length: 40 }, (_, j) => `<p class="c${i}-${j}">paragraph ${j} of page ${i}</p>`).join('\n')}
</body></html>
`;

export default async function (ctx) {
  const { run, write, read, assert } = ctx;
  const heap = /^wasm:\n(?:  .*\n)*?  initial-memory: (\d+)MiB$/m.exec(readFileSync(new URL('../recipe.yaml', import.meta.url), 'utf8'));
  assert.ok(heap, "recipe.yaml's wasm.initial-memory");
  const limit = Number(heap[1]) * 1024;
  for (let i = 0; i < 600; i++) await write(`home/stress/site/d${i % 20}/p${i}.html`, PAGE(i));
  await write('home/stress/detect.sh', 'echo $$ > /tmp/imp-pid\nexec impeccable detect --json "$1" 2>/tmp/imp-err\n');
  await write('home/stress/round.sh', [
    'set -o pipefail',
    "bash /home/stress/detect.sh \"$1\" | { IFS= read -r -n 1 -d '' c; printf 'w%s' \"$c\" > /tmp/imp-writing; until [ -e /tmp/imp-go ]; do sleep 1; done; { printf '%s' \"$c\"; cat; } > \"$2\"; }",
    'echo $? > /tmp/imp-done',
    '',
  ].join('\n'));
  const sh = (s) => run(['bash', '-c', s], { cwd: '/home/stress', env: { SLICC_WASM_BACKTRACE: '1' } });
  const poll = [
    '[ -s /tmp/imp-done ] && { read -r rc < /tmp/imp-done; echo "done $rc"; exit 0; }',
    '[ -s /tmp/imp-pid ] || exit 0',
    'read -r pid < /tmp/imp-pid',
    'w=; [ -e /tmp/imp-writing ] && [ ! -e /tmp/imp-go ] && w=1',
    'n=; v=; while read -r k x u; do [ "$k" = Name: ] && n=$x; [ "$k" = VmSize: ] && v=$x; done < /proc/$pid/status 2>/dev/null',
    'case $n in impeccable*) ;; *) v= ;; esac',
    '[ -n "$v" ] && echo "vm $v"',
    'if [ -n "$w" ]; then echo "end ${v:-0}"; : > /tmp/imp-go; fi',
    'exit 0',
  ].join('\n');
  const detached = async (label, target, out) => {
    const t0 = Date.now();
    const start = await sh(`rm -f /tmp/imp-done /tmp/imp-pid /tmp/imp-writing /tmp/imp-go ${out}; bash /home/stress/round.sh ${target} ${out} </dev/null >/dev/null 2>&1 &`);
    assert.equal(start.status, 0, `${label}: start: ${start.stderr}`);
    let rc;
    let end;
    let peak = 0;
    for (let i = 0; i < 900 && rc === undefined; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      const p = await sh(poll);
      const d = /done (\d+)/.exec(p.stdout);
      if (d) rc = Number(d[1]);
      const v = /vm (\d+)/.exec(p.stdout);
      if (v) peak = Math.max(peak, Number(v[1]));
      const e = /end (\d+)/.exec(p.stdout);
      if (e) end = Number(e[1]);
    }
    const time = Math.round((Date.now() - t0) / 1000);
    const e = await sh('t=0; while IFS= read -r l; do case $l in *"wasm trap"*) t=$((t+1));; esac; done < /tmp/imp-err; echo "traps=$t"; IFS= read -r -n 2 w < /tmp/imp-writing; echo "first=$w"');
    const traps = Number(/traps=(\d+)/.exec(e.stdout)?.[1] ?? 1);
    assert.equal(rc, 2, `${label}: impeccable detect exit (2: findings): ${rc} ${e.stdout}`);
    assert.match(e.stdout, /^first=w\[$/m, `${label}: the --json output was read: ${e.stdout}`);
    assert.ok(end > 0, `${label}: the wasm memory was read while detect wrote its --json output (end ${end})`);
    return { end, peak, time, traps };
  };
  let traps = 0;
  let peak = 0;
  const ends = [];
  const times = [];
  for (let round = 1; round <= 6; round++) {
    const r = await detached(`round ${round}`, '/home/stress/site', '/home/stress/in-heap.json');
    traps += r.traps;
    peak = Math.max(peak, r.peak);
    ends.push(r.end);
    times.push(r.time);
  }
  const most = Math.max(...ends);
  console.log(`stress: 6 × impeccable detect of 600 pages: ${traps} traps, end-of-run memory ${ends.map((k) => Math.round(k / 1024)).join('/')} MiB (polled peak ${Math.round(peak / 1024)} MiB), initial heap ${limit / 1024} MiB, ${times.join('/')} s`);
  assert.equal(traps, 0, 'no wasm trap in 6 rounds');
  assert.ok(peak <= most, `the polled peak (${peak} kB) is no higher than the memory at the end of the run (${most} kB)`);
  for (const [i, end] of ends.entries()) {
    assert.equal(end, limit, `round ${i + 1}: the wasm memory never grows past the initial heap recipe.yaml links (end of run ${end} kB, initial heap ${limit} kB)`);
  }

  const copied = await sh('mkdir -p /home/stress/big && cp -r /home/stress/site /home/stress/big/a && cp -r /home/stress/site /home/stress/big/b');
  assert.equal(copied.status, 0, `copy the site twice: ${copied.stderr}`);
  const big = await detached('1200 pages', '/home/stress/big', '/home/stress/big.json');
  console.log(`stress: impeccable detect of 1200 pages (the site twice): ${big.traps} traps, end-of-run memory ${Math.round(big.end / 1024)} MiB (polled peak ${Math.round(big.peak / 1024)} MiB), initial heap ${limit / 1024} MiB, ${big.time} s`);
  assert.equal(big.traps, 0, 'no wasm trap while the memory grows past the initial heap');
  assert.ok(big.end > limit, `1200 pages: the wasm memory grew past the initial heap (end of run ${big.end} kB, initial heap ${limit} kB)`);
  assert.ok(big.peak <= big.end, `1200 pages: the polled peak (${big.peak} kB) is no higher than the memory at the end of the run (${big.end} kB)`);
  const relative = (findings, root) => findings.filter((f) => f.file.startsWith(root)).map((f) => JSON.stringify({ ...f, file: f.file.slice(root.length) })).sort();
  const inHeap = relative(JSON.parse(await read('/home/stress/in-heap.json')), '/home/stress/site/');
  const grown = JSON.parse(await read('/home/stress/big.json'));
  assert.ok(inHeap.length > 10000, `the 600-page run's findings (${inHeap.length})`);
  assert.equal(grown.length, 2 * inHeap.length, `1200 pages: twice the 600-page run's findings (${grown.length}, ${inHeap.length})`);
  for (const half of ['a', 'b']) {
    assert.deepEqual(relative(grown, `/home/stress/big/${half}/`), inHeap, `1200 pages: big/${half}'s findings are the 600-page run's, which stayed within the initial heap`);
  }
}
