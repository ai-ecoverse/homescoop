import { count, verdict } from '../../../scripts/musl-qsort.mjs';

const BIN = 'node_modules/@ai-ecoverse/wasm-procps/bin';
const jobs = ['sleep 311', 'sleep 312', 'sleep 313'];

export default async function (ctx) {
  const { run, readBytes, assert } = ctx;
  const lines = [];
  for (const name of ['kill', 'pgrep', 'pkill']) {
    const { ok, line } = verdict(`bin/${name}.wasm`, count(Buffer.from(await readBytes(`${BIN}/${name}.wasm`))));
    assert.ok(ok, line);
    lines.push(line);
  }
  const sh = async (script) => {
    const r = await run(['bash', '-c', script], { cwd: '/tmp' });
    return [r.stdout, r.stderr, r.status];
  };
  assert.deepEqual(await sh('env kill -l; env kill -l 9 TERM 15'), [
    'HUP INT QUIT ILL TRAP ABRT BUS FPE KILL USR1 SEGV USR2 PIPE ALRM TERM STKFLT\nCHLD CONT STOP TSTP TTIN TTOU URG XCPU XFSZ VTALRM PROF WINCH POLL PWR SYS\nKILL\n',
    '',
    0,
  ], 'kill -l');
  const started = await sh(`for s in 311 312 313; do sleep $s & i=$!; n=0; until [[ $(</proc/$i/comm) == sleep ]] || ((n++ == 200)); do sleep 0.05; done; echo $i; sleep 0.1; done`);
  assert.deepEqual(started.slice(1), ['', 0], 'three background jobs');
  const pids = started[0].trim().split('\n');
  assert.equal(pids.length, 3, started[0]);
  try {
    const found = await sh("pgrep -d, -f '^sleep 31[123]$'");
    assert.deepEqual([found[0].trimEnd().split(',').toSorted(), ...found.slice(1)], [pids.toSorted(), '', 0], 'pgrep -d,');
    assert.deepEqual(await sh("pgrep -a -n -f '^sleep 31[123]$'; pgrep -a -o -f '^sleep 31[123]$'"), [`${pids[2]} ${jobs[2]}\n${pids[0]} ${jobs[0]}\n`, '', 0], 'pgrep -n and -o');
    const listed = await sh(`ps --sort=-args -o pid=,args= -p ${pids.join(',')}`);
    assert.deepEqual([listed[0].replace(/^ +/gm, ''), ...listed.slice(1)], [`${pids.map((pid, i) => `${pid} ${jobs[i]}\n`).toReversed().join('')}`, '', 0], 'ps --sort=-args');
    const [start] = await sh(`ps -o lstart= -p ${pids[0]}`);
    assert.match(start.trimEnd(), /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) [A-Z][a-z]{2} [ \d]\d \d\d:\d\d:\d\d \d{4}$/, 'ps -o lstart');
    const killed = await sh(`pkill -TERM -e -f '^sleep 31[123]$'; for i in ${pids.join(' ')}; do n=0; while [[ -e /proc/$i ]] && ((n++ < 200)); do sleep 0.05; done; done; pgrep -f '^sleep 31[123]$'`);
    assert.deepEqual([killed[0].trimEnd().split('\n').toSorted(), ...killed.slice(1)], [pids.map((pid) => `sleep killed (pid ${pid})`).toSorted(), '', 1], 'pkill -e ends all three');
  } finally {
    await sh(`kill ${pids.join(' ')} 2>/dev/null`);
  }
  console.log(`${lines.join('; ')}; kill -l, pgrep, ps --sort and pkill`);
}
