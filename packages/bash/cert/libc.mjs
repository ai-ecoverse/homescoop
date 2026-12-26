import { count, verdict } from '../../../scripts/musl-qsort.mjs';

const WASM = 'node_modules/@ai-ecoverse/wasm-bash/bin/bash.wasm';
const ROWS = [
  ['a glob of 300 files is sorted', 'rm -rf /tmp/bash-libc; mkdir /tmp/bash-libc; cd /tmp/bash-libc; for ((i=300; i>0; i--)); do : > "f$((i * 7919 % 1000)).$i"; done; set -- *; echo $#; prev=; for f; do [[ $f > $prev ]] || echo "$prev before $f"; prev=$f; done; cd /; rm -rf /tmp/bash-libc', '300\n'],
  ['compgen sorts variables', 'zb=1 za=2 zc=3; compgen -v z', 'za\nzb\nzc\n'],
  ['printf %a', "printf '%a %a %.3a\\n' 1 0.1 3.14159265", '0x1p+0 0x1.999999999999ap-4 0x1.922p+1\n'],
  ['real-time signals have names', "kill -l RTMIN; kill -l RTMAX; trap 'echo rt' SIGRTMIN+1; trap -p", "35\n64\ntrap -- 'echo rt' SIGRTMIN+1\n"],
  ['process substitution and named pipes', 'cat <(echo a) <(echo b); rm -f /tmp/bash-fifo; mkfifo /tmp/bash-fifo; echo c > /tmp/bash-fifo & read -r x < /tmp/bash-fifo; echo "$x"; wait; rm /tmp/bash-fifo', 'a\nb\nc\n'],
];

export default async function (ctx) {
  const { run, readBytes, assert } = ctx;
  const wasm = Buffer.from(await readBytes(WASM));
  const { ok, line } = verdict('bin/bash.wasm', count(wasm));
  assert.ok(ok, line);
  for (const [why, script, out] of ROWS) {
    const r = await run(['bash', '-c', script], { cwd: '/tmp' });
    assert.deepEqual([r.stdout, r.stderr, r.status], [out, '', 0], why);
  }
  console.log(`${line}; ${ROWS.map(([why]) => why).join('; ')}`);
}
