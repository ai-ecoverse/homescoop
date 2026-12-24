const NOTICES = 'node_modules/@ai-ecoverse/wasm-screen/THIRD-PARTY-NOTICES.md';
const LINES = 2000;

export default async function (ctx) {
  const { run, read, write, assert } = ctx;
  const sh = (script) => run(['bash', '--norc', '-c', script], { cwd: '/root' });
  await write('root/rows.sh', `for i in {1..${LINES}}; do echo "row $i \u4e16\u754c"; done; echo done-$((6*7))\n`);
  const start = await sh(`rm -f long.txt && screen -h ${LINES + 500} -dmS libc bash --norc && for i in {1..25}; do [[ $(screen -ls) == *libc* ]] && break; sleep 0.2; done; screen -S libc -X stuff 'bash rows.sh\\n'; for i in {1..50}; do screen -S libc -X hardcopy -h long.txt; sleep 0.2; [[ $(<long.txt) == *done-42* ]] && break; done; screen -S libc -Q windows '%n %t|'; screen -S libc -X quit`);
  assert.deepEqual([start.stdout, start.stderr, start.status], ['0 bash|', '', 0], 'a session with a long scrollback');
  const rows = (await sh('cat long.txt')).stdout.split('\n').filter((line) => /^row \d/.test(line)).map((line) => line.trimEnd());
  assert.deepEqual(rows, Array.from({ length: LINES }, (_, i) => `row ${i + 1} \u4e16\u754c`), `hardcopy -h writes all ${LINES} lines of the scrollback`);
  const heading = /^## (Emscripten \S+)/m.exec(await read(NOTICES))?.[1];
  assert.ok(heading === 'Emscripten 6.0.9', `THIRD-PARTY-NOTICES.md names ${heading}, not 6.0.9`);
  console.log(`hardcopy -h writes a scrollback of ${LINES} lines with UTF-8; ${heading}`);
}
