import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect } from '../../../scripts/check-threaded-heap.mjs';

const recipe = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'recipe.yaml'), 'utf8');
const MIB = 1024 * 1024;
const NS = '100.100.100.100';
const N = 120;
const HOSTS = 30;
const R = '/tmp/bs';

function stressZone(req) {
  const b = req.tcp;
  if (b.length < 2 || b.length < 2 + ((b[0] << 8) | b[1])) return null;
  const q = b.slice(2, 2 + ((b[0] << 8) | b[1]));
  const u16 = (n) => [(n >> 8) & 255, n & 255];
  let i = 12;
  const labels = [];
  while (q[i]) {
    labels.push(String.fromCharCode(...q.slice(i + 1, i + 1 + q[i])));
    i += q[i] + 1;
  }
  const qtype = (q[i + 1] << 8) | q[i + 2];
  const qend = i + 5;
  const m = /^n(\d+)\.stress\.test$/.exec(labels.join('.').toLowerCase());
  const ans = m && qtype === 1 ? [0xc0, 0x0c, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, 192, 0, 2, (Number(m[1]) % 250) + 1] : [];
  const a = new Uint8Array([
    q[0], q[1], 0x81, m ? 0x80 : 0x83, ...u16(1), ...u16(ans.length ? 1 : 0), 0, 0, 0, 0,
    ...q.slice(12, qend), ...ans,
  ]);
  return new Uint8Array([...u16(a.length), ...a]);
}

function addr(k) {
  return `192.0.2.${(k % 250) + 1}`;
}

function batch(lines) {
  return lines.map((l) => `${l}\n`).join('');
}

function jobs(round, measure) {
  const peak = (f) => (measure ? `HOMESCOOP_WASM_PEAK=${R}/p/${f}.$k.peak ` : '');
  const ks = Array.from({ length: N }, (_, i) => round * 1000 + i);
  return {
    tcp: { cmd: `dig -f ${R}/tcp.${round}`, file: batch(ks.map((k) => `+tcp +short @${NS} n${k}.stress.test`)), want: ks.map(addr) },
    udp: { cmd: `dig -f ${R}/udp.${round}`, file: batch(ks.map((k) => `+short +tries=1 @${NS} n${k}.stress.test`)), want: ks.map(addr) },
    stub: {
      cmd: `dig -f ${R}/stub.${round}`,
      file: batch(ks.map((k, i) => (i % 2 ? `+short n${k}.stress.test` : '+short host.slicc.internal'))),
      want: ks.map((k, i) => (i % 2 ? addr(k) : '10.0.2.2')),
    },
    host: {
      cmd: `k=${round * 1000}; while [ $k -lt ${round * 1000 + HOSTS} ]; do ${peak('host')}host n$k.stress.test ${NS} || exit $?; ${peak('hstub')}host -t a host.slicc.internal || exit $?; k=$((k+1)); done`,
      want: Array.from({ length: HOSTS }, (_, i) => [`n${round * 1000 + i}.stress.test has address ${addr(round * 1000 + i)}`, 'host.slicc.internal has address 10.0.2.2']).flat(),
    },
  };
}

function roundScript(work, measure) {
  const names = Object.keys(work);
  return [
    `cd ${R}; rm -rf *.rc *.out *.err p; mkdir p`,
    ...names.map((n) => `( (export SLICC_WASM_BACKTRACE=1${measure ? ` HOMESCOOP_WASM_PEAK=${R}/p/${n}.peak` : ''}; ${work[n].cmd}) >${n}.out 2>${n}.err </dev/null; echo $? > ${n}.rc ) &`),
    'declare -A vm; m=0',
    `while [ "$(ls *.rc 2>/dev/null | wc -l)" -lt ${names.length} ]; do`,
    '  for s in /proc/[0-9]*/status; do n=; while read -r k v u; do case $k in Name:) n=$v;; VmSize:) case $n in dig|host) [ "${vm[$n]:-0}" -lt "$v" ] && vm[$n]=$v;; esac;; esac; done < $s 2>/dev/null; done',
    'done; wait',
    `for n in ${names.join(' ')}; do t=0; while IFS= read -r l; do case $l in *"wasm trap"*|*"out of bounds"*|*RuntimeError*|*unreachable*) t=$((t+1));; esac; done < $n.err; echo "job $n rc=$(cat $n.rc) traps=$t"; done`,
    'for n in "${!vm[@]}"; do echo "vm $n ${vm[$n]}"; done',
    'for f in p/*.peak; do [ -s "$f" ] || continue; read -r e s < "$f"; echo "peak ${f#p/} $e $s"; done',
  ].join('\n');
}

export default async function stress(ctx) {
  const { run, write, readBytes, assert, uplink } = ctx;
  const measure = process.env.WASIX_BIND_HEAP_MEASURE === '1';
  const initialMiB = Number(/^wasm:\n(?:  .*\n)*?  initial-memory: (\d+)MiB$/m.exec(recipe)?.[1]);
  if (!measure) {
    assert.ok(initialMiB > 0, 'recipe.yaml has wasm.initial-memory in MiB (homescoop#1880)');
    for (const name of ['dig', 'host', 'nslookup']) {
      const mod = inspect(await readBytes(`/node_modules/${ctx.npmName}/bin/${name}.wasm`));
      assert.ok(mod?.memory?.shared && mod.fills + mod.copies > 0, `bin/${name}.wasm is a threaded bulk-memory module: ${JSON.stringify(mod?.memory)}`);
      assert.equal(mod.memory.initial * 65536, initialMiB * MIB, `bin/${name}.wasm links the ${initialMiB} MiB initial memory of recipe.yaml wasm (homescoop#1880; 9.20.29-3 links 8.875 MiB): ${(mod.memory.initial * 65536) / MIB} MiB`);
    }
  }
  await uplink({ peers: { [`${NS}:53`]: { tcp: stressZone.toString() } } });
  const sh = async (script) => {
    const r = await run(['bash', '-c', script], { cwd: '/tmp' });
    assert.equal(r.status, 0, `rc=${r.status}\n${script.slice(0, 400)}\n${r.stdout.slice(-2000)}\n${r.stderr.slice(-2000)}`);
    return r.stdout;
  };
  await sh(`rm -rf ${R}; mkdir -p ${R}/p`);
  const rounds = measure ? 2 : 3;
  const vm = {};
  const peaks = {};
  let traps = 0;
  for (let round = 1; round <= rounds; round++) {
    const work = jobs(round, measure);
    for (const [n, j] of Object.entries(work)) if (j.file) await write(`${R}/${n}.${round}`, j.file);
    const out = await sh(roundScript(work, measure));
    for (const [n, j] of Object.entries(work)) {
      const m = new RegExp(`^job ${n} rc=(\\d+) traps=(\\d+)$`, 'm').exec(out) ?? [];
      const got = await sh(`cat ${R}/${n}.out; echo ---; tail -c 1500 ${R}/${n}.err`);
      assert.equal(m[1], '0', `round ${round} ${n} (${j.cmd.slice(0, 120)}): ${out}\n${got.slice(-2500)}`);
      traps += Number(m[2] ?? 1);
      const lines = got.split('\n---\n')[0].split('\n').filter((l) => /^(\d+\.){3}\d+$| has address /.test(l));
      assert.deepEqual(lines, j.want, `round ${round} ${n}: every lookup answered, in order`);
    }
    for (const [, name, kb] of out.matchAll(/^vm (\S+) (\d+)$/gm)) vm[name] = Math.max(vm[name] ?? 0, Number(kb));
    for (const [, file, end, size] of out.matchAll(/^peak (\S+) (\d+) (\d+)$/gm)) {
      const k = file.replace(/\.\d+\.peak$|\.peak$/, '');
      peaks[k] = Math.max(peaks[k] ?? 0, Number(end));
      peaks[`${k}.memory`] = Math.max(peaks[`${k}.memory`] ?? 0, Number(size));
    }
  }
  const mib = (b) => Math.round((b / MIB) * 10) / 10;
  console.log(`stress: ${rounds} rounds of 3 concurrent dig -f batches of ${N} lookups (+tcp @${NS}, UDP then TCP @${NS}, the kernel's DNS stub with no server) and ${HOSTS} × 2 host runs beside them: ${traps} wasm traps; VmSize peak MiB ${JSON.stringify(Object.fromEntries(Object.entries(vm).map(([k, v]) => [k, mib(v * 1024)])))}${Object.keys(peaks).length ? `; malloc heap end MiB ${JSON.stringify(Object.fromEntries(Object.entries(peaks).map(([k, v]) => [k, mib(v)])))}` : ''}`);
  assert.equal(traps, 0, 'no wasm trap (homescoop#1287, slicc-kernel#1172)');
  if (measure) return;
  for (const name of ['dig', 'host']) {
    assert.ok(vm[name] > 0, `${name}: VmSize was read from /proc/<pid>/status`);
    assert.equal(vm[name], initialMiB * 1024, `${name}: the memory stays at the ${initialMiB} MiB initial heap, so malloc never calls memory.grow (recipe.yaml wasm, wasix-sysroot -40's malloc uses the initial pages; homescoop#1880, #1287): VmSize peak ${vm[name]} kB`);
  }
}
