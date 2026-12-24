const LIB = '/node_modules/@ai-ecoverse/wasi-zig/lib';
const LIMIT_S = 600;
const LIMIT_MIB = 2048;
const PROBE = 'm=0; for d in /proc/[0-9]*; do read -r c < $d/comm || continue; [ "$c" = zig ] || continue; while read -r k v u; do [ "$k" = VmSize: ] && [ $v -gt $m ] && m=$v; done < $d/status; done 2>/dev/null; echo $m';

export default async function (ctx) {
  const { run, write, read, readBytes, assert, addUser } = ctx;
  const ida = await addUser({ name: 'ida' });
  const H = '/home/ida';
  const L = `${H}/lib`;
  const T = 'home/ida/lib/prebuilt/tools';
  const out = (r) => `rc=${r.status}\n--- stdout\n${r.stdout.slice(-1500)}\n--- stderr\n${r.stderr.slice(-2500)}`;
  const sh = (cmd) => run(['bash', '-c', cmd], { cwd: H, user: 'ida' });
  const compiled = async () => (await sh('shopt -s nullglob; set -- .cache/zig/o/*/maker.wasm; echo $#')).stdout.trim();
  const init = async (tag, env = '', limitS = LIMIT_S) => {
    const start = await sh(`mkdir ${tag} && cd ${tag} && bash -c '${env} zig init --minimal >../${tag}.out 2>../${tag}.err; echo $? > ../${tag}.rc' </dev/null >/dev/null 2>&1 &`);
    assert.equal(start.status, 0, `${tag}: start: ${out(start)}`);
    const t0 = Date.now();
    let memory = 0;
    for (;;) {
      await new Promise((r) => setTimeout(r, 250));
      memory = Math.max(memory, Math.round(Number((await sh(PROBE)).stdout.trim() || 0) / 1024));
      const s = (Date.now() - t0) / 1000;
      if ((await sh(`[ -s ${tag}.rc ] && echo y`)).stdout.trim() === 'y') {
        const file = async (ext) => (await read(`home/ida/${tag}.${ext}`)) ?? '';
        const r = { status: Number(await file('rc')), stdout: await file('out'), stderr: await file('err'), s, memory, compiled: await compiled() };
        console.log(`maker: ${tag} rc ${r.status} in ${s.toFixed(1)} s, zig's memory up to ${memory} MiB, ${r.compiled} compiled maker(s) in the cache`);
        return r;
      }
      assert.ok(s < limitS, `${tag}: no exit within ${limitS} s`);
    }
  };
  const named = async (tag) => /\.name = \.(\w+),/.exec((await read(`home/ida/${tag}/build.zig.zon`)) ?? '')?.[1];

  let r = await run(['bash', '-c', `cp -r ${LIB} ${L} && chmod 755 ${L}/prebuilt/tools/maker.wasm && chown -R ${ida.uid}:${ida.gid} ${H} && chmod 755 ${H}`], { cwd: '/' });
  assert.equal(r.status, 0, `setup: ${out(r)}`);

  r = await init('shipped');
  assert.equal(r.status, 0, `0032 the first zig init: ${out(r)}`);
  assert.equal(await named('shipped'), 'shipped', '0032 writes the project');
  assert.equal(r.compiled, '0', `0032 with the package's maker, in an empty cache, without compiling one: ${out(r)}`);
  r = await init('copied', `ZIG_LIB_DIR=${L}`);
  assert.equal(r.status, 0, out(r));
  assert.equal(r.compiled, '0', `control: an unchanged copy of the lib directory still matches: ${out(r)}`);

  const files = (await read(`${T}/maker.files`)) ?? '';
  assert.match(files, /^[0-9a-f]{32}\nprebuilt\/tools\/maker\.wasm\n(?:.+\n)*compiler\/Maker\.zig\n/, 'the list of what maker was built from');
  await write(`${T}/maker.files`, files.replace(/^[0-9a-f]{32}/, '0'.repeat(32)));
  r = await init('otherversion', `ZIG_LIB_DIR=${L}`);
  assert.equal(r.status, 0, `0032 with a maker of another zig version (its digest has the version in it), zig compiles its own: ${out(r)}`);
  assert.equal(r.compiled, '1', `0032 into the cache: ${out(r)}`);
  assert.equal(await named('otherversion'), 'otherversion', '0032 which works the same');
  assert.ok(r.memory > 256, `the whole zig process is measured while it compiles, not only LLVM's malloc: ${r.memory} MiB`);
  assert.ok(r.memory <= LIMIT_MIB, `0032 the compile stays within ${LIMIT_MIB} MiB: ${r.memory} MiB`);
  const own = (await sh('echo .cache/zig/o/*/maker.wasm')).stdout.trim();
  const [here, shipped] = [await readBytes(`home/ida/${own}`), await readBytes(`${LIB}/prebuilt/tools/maker.wasm`.slice(1))];
  console.log(`maker: the one compiled in the kernel (${here?.length} bytes) and the prebuilt one (${shipped?.length} bytes) are ${here && shipped && here.equals(shipped) ? 'identical' : 'different'}`);

  await write(`${T}/maker.files`, files);
  r = await sh('truncate -s 1000 lib/prebuilt/tools/maker.wasm');
  assert.equal(r.status, 0, out(r));
  r = await init('damaged', `ZIG_LIB_DIR=${L}`);
  assert.equal(r.status, 0, `0032 a maker.wasm that isn't the one listed is not run: ${out(r)}`);
  assert.equal(r.compiled, '1', `0032 the compiled one from the cache is: ${out(r)}`);

  r = await sh(`cp ${LIB}/prebuilt/tools/maker.wasm lib/prebuilt/tools/maker.wasm`);
  assert.equal(r.status, 0, out(r));
  await write('home/ida/lib/compiler/Maker.zig', `${await read('home/ida/lib/compiler/Maker.zig')}\ncomptime {\n    @compileError("a changed Maker.zig");\n}\n`);
  r = await init('changed', `ZIG_LIB_DIR=${L}`);
  assert.notEqual(r.status, 0, `0032 with a changed source file, zig compiles that: ${out(r)}`);
  assert.match(r.stderr, /Maker\.zig:\d+:\d+: error: a changed Maker\.zig/, `0032 and doesn't run the prebuilt maker: ${out(r)}`);

  r = await init('debug', 'ZIG_DEBUG_CMD=1');
  assert.equal(r.status, 0, `0032 ZIG_DEBUG_CMD wants a debug build, which isn't shipped: ${out(r)}`);
  assert.equal(r.compiled, '2', `0032 so zig compiles one: ${out(r)}`);

  console.log('maker: the shipped maker runs at once; for another version, a damaged file, a changed source file or a debug build, zig uses one it compiled');
}
