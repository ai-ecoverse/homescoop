import { readFileSync } from 'node:fs';

export const build = { asyncify: true };

const START = { R49_KEEP: 'kept', R49_CHANGE: 'old', R49_GONE: 'secret' };
const CHANGED = { R49_CHANGE: 'changed', R49_KEEP: 'kept', R49_NEW: 'new = with\\nnewline', R49_TWICE: '' };
const ASSIGNED = { R49_CHANGE: 'assigned', R49_NEW: 'assigned' };
const GIVEN = { R49_CHANGE: 'given', R49_GIVEN: 'by the call' };
const MANY = 3000;

const OWN = ['start', 'changed', 'cleared', 'null', 'empty', 'assigned', 'many'];
const ENV = ['environ', 'given', 'none', 'NULL'];
const STATES = {
  execv: OWN, execl: OWN, execvp: OWN, execlp: OWN, execve: ENV, execle: ENV,
  execvpe: ENV, fexecve: ENV, popen: OWN, system: OWN, posix_spawn: ENV, posix_spawnp: ENV,
};
const SHELL = new Set(['popen', 'system']);
const SHELL_SETS = new Set(['HOME', 'LANG', 'LOGNAME', 'OLDPWD', 'PATH', 'SHLVL', 'USER', '_']);
const NO_VALUES = new Set(['cleared', 'null', 'NULL', 'none', 'empty']);

function environment(line) {
  const at = line.indexOf(':');
  const many = / many=(\d+)$/.exec(line);
  const list = [...line.slice(at + 1, many ? many.index : undefined).matchAll(/ \[([^=\]]+)=(.*?)\](?= \[|$)/g)];
  return { row: line.slice(0, at), env: Object.fromEntries(list.map((m) => [m[1], m[2]])), many: many ? Number(many[1]) : 0 };
}

function others(start) {
  return Object.fromEntries(Object.entries(start).filter(([name]) => !name.startsWith('R49_')));
}

function linux(start, state) {
  if (state === 'start') return { env: start, many: 0 };
  if (state === 'changed' || state === 'environ') return { env: { ...others(start), ...CHANGED }, many: 0 };
  if (state === 'many') return { env: { ...others(start), ...CHANGED }, many: MANY };
  if (state === 'assigned') return { env: ASSIGNED, many: 0 };
  if (state === 'given') return { env: GIVEN, many: 0 };
  return { env: {}, many: 0 };
}

function published(name, state) {
  if (name === 'execv' || name === 'execl') return state !== 'start';
  if (name === 'execvp' || name === 'execlp' || name === 'popen') return state === 'cleared' || state === 'null';
  return state === 'NULL' && name !== 'execvpe' && name !== 'fexecve';
}

function text({ env, many }, name) {
  const drop = (key) => key === 'PWD' || (SHELL.has(name) && SHELL_SETS.has(key));
  const list = Object.entries(env).filter(([key]) => !drop(key)).sort(([a], [b]) => (a < b ? -1 : 1));
  return `${list.map(([key, value]) => `[${key}=${value}]`).join(' ')}${many ? ` many=${many}` : ''}`;
}

export default async function ({ assert, run, wasm, variant, kernelVersion }) {
  const baseline = process.env.R49_BASELINE === '1';
  const sections = WebAssembly.Module.customSections(new WebAssembly.Module(readFileSync(wasm)), 'slicc.libc');
  assert.equal(sections.length, 1, `${wasm}: ${sections.length} slicc.libc sections`);
  const marker = Buffer.from(sections[0]).toString('utf8');
  if (baseline) assert.equal(marker, 'wasix-sysroot 2025.9.30-48');
  else {
    assert.match(marker, /^wasix-sysroot 2025\.9\.30-\d+$/, `slicc.libc: ${JSON.stringify(marker)}`);
    assert.ok(Number(marker.split('-').pop()) >= 49, marker);
  }
  const go = (argv) => run(argv, { cwd: '/tmp', env: START });
  const first = await go(['r49', 'show', 'start']);
  assert.equal(first.status, 0, first.stderr);
  const start = environment(first.stdout.trimEnd()).env;
  for (const [name, value] of Object.entries(START)) assert.equal(start[name], value, first.stdout);
  assert.ok(start.PATH && start.HOME, first.stdout);

  const got = new Map();
  const forked = await go(['r49', 'fork']);
  assert.equal(forked.status, 0, `${forked.stdout}\n${forked.stderr}`);
  for (const line of forked.stdout.trimEnd().split('\n')) {
    const row = line.slice(0, line.indexOf(':'));
    got.set(row, `${got.has(row) ? `${got.get(row)}; ` : ''}${line}`);
  }
  const rows = [];
  for (const way of ['fork', 'direct', 'thread', 'threadfork', 'parent'])
    for (const [name, states] of Object.entries(STATES))
      for (const state of states) {
        if (way === 'parent' && !['changed', 'cleared'].includes(state)) continue;
        const row = `${way} ${name} ${state}`;
        rows.push({ row, name, state });
        if (way === 'fork') continue;
        const r = await go(['r49', way, name, state]);
        got.set(row, r.status ? `${r.stdout.trimEnd()}; ${row}: exit ${r.status}` : r.stdout.trimEnd());
      }

  const wrong = [];
  const lost = [];
  for (const { row, name, state } of rows) {
    const line = got.get(row) ?? '';
    if (name === 'fexecve' || (baseline && name === 'execvpe')) {
      const want = name === 'fexecve' ? `${row}: Invalid argument; ${row}: exit 4` : `${row}: exit 134`;
      if (line.replace(/^; /, '') !== want) wrong.push(`${row}\n want ${want}\n  got ${line}`);
      continue;
    }
    const seen = environment(line);
    const old = baseline && published(name, state);
    const want = `${row}: ${text(old ? { env: start, many: 0 } : linux(start, state), name)}`;
    const have = `${seen.row}: ${text(seen, name)}`;
    if (have !== want) wrong.push(`${row}\n want ${want}\n  got ${have}\n  raw ${line}`);
    if (old) lost.push(row);
    if (!old && NO_VALUES.has(state)) {
      const left = Object.keys(seen.env).filter((key) => key !== 'PWD' && !(SHELL.has(name) && SHELL_SETS.has(key)));
      if (left.length) wrong.push(`${row}: ${left.join(' ')} left over`);
    }
  }
  assert.equal(wrong.length, 0, `${wrong.length} of ${rows.length} rows\n${wrong.slice(0, 12).join('\n')}`);

  const shell = await go(['r49', 'shell']);
  const value = baseline ? 'shell: [old] [kept] [secret] []' : 'shell: [changed] [kept] [unset] [new = with\nnewline]';
  assert.equal(shell.stdout.trimEnd(), value, `${shell.stdout}${shell.stderr}`);
  assert.equal(shell.status, 0, shell.stderr);
  const refused = await go(['r49', 'refused']);
  const missing = 'No such file or directory';
  const denied = 'Permission denied';
  assert.deepEqual(refused.stdout.trimEnd().split('\n'), [
    `execv /tmp/r49-missing: -1 ${missing}`,
    `execl /tmp/r49-missing: -1 ${missing}`,
    `execv /tmp: -1 ${denied}`,
    `execl /tmp: -1 ${denied}`,
  ]);
  assert.equal(refused.status, 0, refused.stderr);
  console.log(`slicc.libc: ${marker}`);
  if (baseline)
    console.log(`r49 baseline (${variant}, slicc-kernel ${kernelVersion}): ${lost.length} of ${rows.length} rows start the child with the environment the process started with, R49_GONE=secret included: execv and execl always, execvp, execlp and popen after clearenv() or environ = NULL, execve, execle, posix_spawn and posix_spawnp with a NULL environment. execvpe traps, fexecve is EINVAL. The other rows match Linux.`);
  else
    console.log(`r49 (${variant}, slicc-kernel ${kernelVersion}): ${rows.length} rows: the child gets exactly the caller's environment, or the one passed to the call, after fork, without fork, from a thread, after fork in a thread, and with the change made before the fork; fexecve is EINVAL`);
}
