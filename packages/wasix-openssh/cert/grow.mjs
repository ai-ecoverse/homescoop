import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const recipe = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'recipe.yaml'), 'utf8');
const FILES = 50000;
const ROUNDS = 3;
const NAMES = Array.from({ length: FILES }, (_, i) => `f_${String(i).padStart(5, '0')}`);
const TRAP = /wasm trap|out of bounds|RuntimeError/;

function poll(name, cmd) {
  return [
    `rm -f /tmp/gr/${name}.out /tmp/gr/${name}.err`,
    `(SLICC_WASM_BACKTRACE=1 ${cmd}) >/tmp/gr/${name}.out 2>/tmp/gr/${name}.err & pid=$!; declare -A pk; b=; while read -r k v u; do [ "$k" = VmSize: ] && b=$v; done < /proc/$$/status`,
    'while kill -0 $pid 2>/dev/null; do',
    '  for s in /proc/[0-9]*/status; do n=; while read -r k v u; do case $k in Name:) n=$v;; VmSize:) case $n in ssh|scp|sftp) [ "$v" = "$b" ] || [ "$v" -le "${pk[$n]:-0}" ] || pk[$n]=$v;; esac;; esac; done < $s 2>/dev/null; done',
    'done; wait $pid; rc=$?',
    `echo "${name} rc=$rc sftp=\${pk[sftp]:-0} scp=\${pk[scp]:-0} ssh=\${pk[ssh]:-0}"; [ $rc = 0 ] || tail -5 /tmp/gr/${name}.err`,
  ].join('\n');
}

export default async function grow(ctx) {
  const { run, assert, hostXfer, readFile } = ctx;
  const initialMiB = Number(/^wasm:\n(?:  .*\n)*?  initial-memory: (\d+)MiB$/m.exec(recipe)?.[1]);
  assert.ok(initialMiB > 0, 'recipe.yaml has wasm.initial-memory in MiB');
  const initialKB = initialMiB * 1024;
  const dir = join(hostXfer, 'grow');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const n of NAMES) writeFileSync(join(dir, n), `${n}\n`);
  const o = '-o BatchMode=yes';
  const host = 'sshd.cert.internal';
  const text = async (path) => Buffer.from(await readFile(path)).toString('utf8');
  const peak = {};
  const took = {};
  let traps = 0;
  const step = async (round, name, cmd) => {
    const t0 = Date.now();
    const r = await run(['bash', '-c', poll(name, cmd)]);
    (took[name] ??= []).push(Math.round((Date.now() - t0) / 1000));
    const m = new RegExp(`^${name} rc=(\\d+) sftp=(\\d+) scp=(\\d+) ssh=(\\d+)$`, 'm').exec(r.stdout) ?? [];
    assert.equal(Number(m[1] ?? 1), 0, `round ${round} ${name}: ${r.stdout} ${r.stderr}`);
    const p = (peak[name] ??= {});
    for (const [i, tool] of ['sftp', 'scp', 'ssh'].entries()) if (Number(m[i + 2])) p[tool] = Math.max(p[tool] ?? 0, Number(m[i + 2]));
    const trapped = (await text(`/tmp/gr/${name}.err`)).split('\n').filter((l) => TRAP.test(l));
    traps += trapped.length;
    assert.deepEqual(trapped, [], `round ${round} ${name}: wasm trap on stderr`);
  };
  await run(['bash', '-c', 'rm -rf /tmp/gr; mkdir -p /tmp/gr']);
  for (let round = 1; round <= ROUNDS; round++) {
    await step(round, 'ls', `printf 'ls -1 ${dir}/f_*\\n' | sftp -q ${o} -b - ${host}`);
    const listed = (await text('/tmp/gr/ls.out')).split('\n').filter((l) => l.startsWith(`${dir}/`)).map((l) => l.slice(dir.length + 1).trim());
    assert.equal(listed.length, FILES, `round ${round} sftp ls -1 ${dir}/f_*: ${listed.length} names`);
    assert.deepEqual([...new Set(listed)].sort(), NAMES, `round ${round} sftp ls: every name once`);
    if (round > 1) continue;
    await step(round, 'scp', `scp -q -r ${o} ${host}:${dir} /tmp/gr/scp`);
    const ls = await run(['bash', '-c', 'ls -1 /tmp/gr/scp > /tmp/gr/scp.ls; echo rc=$?']);
    assert.match(ls.stdout, /^rc=0$/m, `ls /tmp/gr/scp: ${ls.stderr}`);
    const copied = (await text('/tmp/gr/scp.ls')).split('\n').filter(Boolean);
    assert.deepEqual(copied, NAMES, `scp -r: ${copied.length} files`);
    for (const n of [NAMES[0], NAMES[12345], NAMES[FILES - 1]]) assert.equal(await text(`/tmp/gr/scp/${n}`), `${n}\n`, `scp -r: ${n}`);
  }
  await run(['bash', '-c', 'rm -rf /tmp/gr']);
  rmSync(dir, { recursive: true, force: true });
  console.log(`grow: ${FILES} remote files, ${ROUNDS} × sftp ls -1 <dir>/f_* and 1 × scp -r: ${traps} traps; VmSize peak kB ${JSON.stringify(peak)} (initial ${initialKB} kB); seconds ${JSON.stringify(took)}`);
  assert.ok((peak.ls.sftp ?? 0) > initialKB, `sftp grows past the ${initialMiB} MiB initial heap, so this spec exercises memory.grow: VmSize peak ${peak.ls.sftp} kB`);
}
