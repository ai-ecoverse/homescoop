import { count, verdict } from '../../../scripts/musl-qsort.mjs';

const WASM = 'node_modules/@ai-ecoverse/wasm-gmake/bin/make.wasm';
const DIR = '/tmp/make-libc';
const N = 2000;
const words = Array.from({ length: N }, (_, i) => `w${String((i * 7919) % 1009).padStart(4, '0')}`);
const sorted = [...new Set(words)].toSorted();
const MAKEFILE = `S := $(sort ${words.join(' ')})
all: ; @echo $(words $S) $(firstword $S) $(lastword $S) && test '$S' = '${sorted.join(' ')}' && echo in order
wild: ; @echo $(wildcard f*)
load: a b c ; @echo done
a b c: ; @sleep 0.3 && echo $@ > $@.out
newer: old ; @echo remade
`;

export default async function (ctx) {
  const { run, write, readBytes, assert } = ctx;
  const { ok, line } = verdict('bin/make.wasm', count(Buffer.from(await readBytes(WASM))));
  assert.ok(ok, line);
  await write(`${DIR.slice(1)}/Makefile`, MAKEFILE);
  const sh = async (script) => {
    const r = await run(['bash', '-c', `cd ${DIR} && ${script}`]);
    return [r.stdout, r.stderr, r.status];
  };
  assert.deepEqual(await sh('make'), [`${sorted.length} ${sorted[0]} ${sorted.at(-1)}\nin order\n`, '', 0], `$(sort) of ${N} words, each kept once`);
  assert.deepEqual(await sh('touch f10 f2 f1 fa && make wild'), ['f1 f10 f2 fa\n', '', 0], '$(wildcard) in order');
  assert.deepEqual(await sh('make -s -j3 -l 100 load && cat a.out b.out c.out'), ['done\na\nb\nc\n', '', 0], 'make -j3 with a load limit');
  assert.deepEqual(await sh("touch -d '2024-02-29 12:34:56.1' old && touch -d '2024-02-29 12:34:56.2' newer && make -s newer; touch -d '2024-02-29 12:34:56.3' old && make -s newer"), ['remade\n', '', 0], 'file times with parts of a second: only the older target is remade');
  console.log(`${line}; $(sort) of ${N} words, $(wildcard), make -j3 -l, file times`);
}
