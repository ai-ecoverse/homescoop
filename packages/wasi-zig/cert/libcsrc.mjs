import { execFileSync } from 'node:child_process';

const recipe = (name, field) => execFileSync(process.execPath, [new URL('../../../scripts/read-recipe.mjs', import.meta.url).pathname, name, '--field', field], { encoding: 'utf8' }).trim();

export default async function (ctx) {
  const { run, write, assert } = ctx;
  const R = '/home/zl';
  await write('home/zl/hello.c', '#include <stdio.h>\nint main(void) { puts("hello from simd128"); return 0; }\n');
  const out = (r) => `rc=${r.status}\n--- stdout\n${r.stdout.slice(-1500)}\n--- stderr\n${r.stderr.slice(-2500)}`;
  const detached = async (tag, cmd, cwd, limitS = 1500) => {
    const start = await run(['bash', '-c', `rm -f ${tag}.rc; bash -c '${cmd} >${tag}.out 2>${tag}.err; echo $? > ${tag}.rc' </dev/null >/dev/null 2>&1 &`], { cwd });
    assert.equal(start.status, 0, `${tag}: start: ${out(start)}`);
    const t0 = Date.now();
    for (;;) {
      await new Promise((r) => setTimeout(r, 2000));
      const p = await run(['bash', '-c', `[ -s ${tag}.rc ] && { read -r rc < ${tag}.rc; echo "rc=$rc"; echo ---; cat ${tag}.out; echo ---; cat ${tag}.err; }; exit 0`], { cwd });
      const m = /^rc=(\d+)\n---\n([\s\S]*?)---\n([\s\S]*)$/.exec(p.stdout);
      if (m) {
        console.log(`libcsrc: ${tag} rc ${m[1]} in ${Math.round((Date.now() - t0) / 1000)} s`);
        return { status: Number(m[1]), stdout: m[2], stderr: m[3] };
      }
      assert.ok(Date.now() - t0 < limitS * 1000, `${tag}: no exit within ${limitS} s`);
    }
  };

  let r = await run(['bash', '-c', 'test -d /node_modules/@ai-ecoverse/wasi-zig/lib/prebuilt && test ! -e /node_modules/@ai-ecoverse/wasi-zig/lib/libc/wasi && test ! -e /node_modules/@ai-ecoverse/wasi-zig-libc-src'], { cwd: R });
  assert.equal(r.status, 0, `#2436 wasi-zig is installed without its libc sources, and wasi-zig-libc-src is not installed: ${out(r)}`);

  r = await detached('simd', 'zig cc -target wasm32-wasi -mcpu=generic+simd128 hello.c -o hello.wasm', R);
  assert.notEqual(r.status, 0, `#2436 a non-baseline CPU needs wasi-libc's C sources: ${out(r)}`);
  assert.match(r.stderr, /wasi-libc for this target builds from its C sources, which are not installed/, `#2436 zig says why: ${out(r)}`);
  const version = recipe('wasi-zig', 'toolchain.libc-src');
  assert.equal(version.replace(/-\d+$/, ''), recipe('wasi-zig', 'version'), 'the libc sources named are this Zig version\'s');
  assert.ok(r.stderr.includes(`install them with: pnpm add -g @ai-ecoverse/wasi-zig-libc-src@${version}\n`), `#2436 and how to install the ones that match, ${version}: ${out(r)}`);
  assert.doesNotMatch(r.stderr, /ipk/, `#2436 not with SLICC 6's ipk: ${out(r)}`);

  console.log('libcsrc: zig cc -mcpu=generic+simd128 without wasi-zig-libc-src says to pnpm add -g @ai-ecoverse/wasi-zig-libc-src at the version that matches');
}
