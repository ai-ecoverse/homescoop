import { count, verdict } from '../../../scripts/musl-qsort.mjs';

const WASM = 'node_modules/@ai-ecoverse/wasm-coreutils/bin/coreutils.wasm';
const SEES_GROWTH = [1, 100, 4];
const ROWS = [
  { why: 'tee -p writes on after a pause in its input', sh: '{ echo a; sleep 0.5; echo b; } | tee -p x | cat; echo "rc ${PIPESTATUS[*]}"; cat x', out: 'a\nb\nrc 0 0 0\na\nb\n' },
  { why: 'tee --output-error=warn-nopipe, the same', sh: '{ echo a; sleep 0.5; echo b; } | tee --output-error=warn-nopipe x | cat; echo "rc ${PIPESTATUS[*]}"; cat x', out: 'a\nb\nrc 0 0 0\na\nb\n' },
  { why: 'tee -p goes on writing its file when the reader has left', sh: '{ echo a; sleep 0.4; echo b; sleep 0.4; echo c; } | tee -p x | head -n 1; echo "rc ${PIPESTATUS[1]}"; cat x', out: 'a\nrc 0\na\nb\nc\n' },
  { why: 'tail -f follows a file and ends with --pid', sh: 'echo one > g; { sleep 0.6; echo two >> g; sleep 0.6; } & timeout 20 tail -s 0.1 --pid=$! -f g; echo "rc $?"', out: 'one\ntwo\nrc 0\n', before: 'one\nrc 0\n' },
  { why: 'sleep infinity sleeps until it is stopped', sh: 'timeout 1 sleep infinity; echo "rc $?"', out: 'rc 124\n' },
  { why: 'sort of 30,000 lines, by number, by name and by key', sh: 'seq 30000 | shuf --random-source=<(yes) > n; [ "$(sort -n n | cksum)" = "$(seq 30000 | cksum)" ] && sort n | sort -c && sort -k1,1nr n | head -n 1', out: '30000\n' },
];

const atLeast = (v, want) => {
  for (let i = 0; i < want.length; i++) if (v[i] !== want[i]) return v[i] > want[i];
  return true;
};

export default async function (ctx) {
  const { run, readBytes, assert } = ctx;
  const { ok, line } = verdict('bin/coreutils.wasm', count(Buffer.from(await readBytes(WASM))));
  const made = await run(['mkdir', '-p', '/tmp/cu-waits']);
  assert.equal(made.status, 0, made.stderr);
  const version = await run(['cat', '/proc/version'], { cwd: '/tmp' });
  const kernel = /slicc-kernel (\d+)\.(\d+)\.(\d+)/.exec(version.stdout)?.slice(1).map(Number) ?? [0, 0, 0];
  const grows = atLeast(kernel, SEES_GROWTH);
  for (const { why, sh, out, before } of ROWS) {
    const r = await run(['bash', '-c', sh], { cwd: '/tmp/cu-waits' });
    assert.deepEqual([r.stdout, r.stderr.split('\n')[0]], [grows ? out : before ?? out, ''], why);
  }
  assert.ok(ok, line);
  console.log(`waits on ${/slicc-kernel [\d.]+/.exec(version.stdout)?.[0] ?? 'a kernel without /proc/version'}: ${ROWS.map((r) => r.why).join('; ')}; ${line}`);
}
