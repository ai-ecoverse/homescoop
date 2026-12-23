const LIB = '/node_modules/@ai-ecoverse/wasi-zig/lib';
const LIMIT_S = 600;
const LIMIT_MIB = 2048;

export default async function (ctx) {
  const { run, write, read, assert, addUser } = ctx;
  const ida = await addUser({ name: 'ida' });
  const H = '/home/ida';
  const L = `${H}/lib`;
  const CACHE = new RegExp(`info: ${H}/\\.cache/zig/o/[0-9a-f]{32}/maker\\.wasm init`);
  const out = (r) => `rc=${r.status}\n--- stdout\n${r.stdout.slice(-1500)}\n--- stderr\n${r.stderr.slice(-2500)}`;
  const sh = (cmd) => run(['bash', '-c', cmd], { cwd: H, user: 'ida' });
  const init = async (tag, env = '', limitS = LIMIT_S) => {
    const start = await sh(`mkdir ${tag} && cd ${tag} && bash -c 'ZIG_VERBOSE_CMD=1 HOMESCOOP_WASM_PEAK=${H}/${tag}.peak ${env} zig init --minimal >../${tag}.out 2>../${tag}.err; echo $? > ../${tag}.rc' </dev/null >/dev/null 2>&1 &`);
    assert.equal(start.status, 0, `${tag}: start: ${out(start)}`);
    const t0 = Date.now();
    for (;;) {
      await new Promise((r) => setTimeout(r, 1000));
      const s = (Date.now() - t0) / 1000;
      if ((await sh(`[ -s ${tag}.rc ] && echo y`)).stdout.trim() === 'y') {
        const file = async (ext) => (await read(`home/ida/${tag}.${ext}`)) ?? '';
        const [malloc, memory] = (await file('peak')).trim().split(' ').map((n) => Math.round(Number(n) / 1048576));
        const r = { status: Number(await file('rc')), stdout: await file('out'), stderr: await file('err'), s, malloc, memory };
        console.log(`maker: ${tag} rc ${r.status} in ${Math.round(s)} s, zig's malloc peak ${malloc} MiB, memory ${memory} MiB`);
        return r;
      }
      assert.ok(s < limitS, `${tag}: no exit within ${limitS} s`);
    }
  };
  const named = async (tag) => /\.name = \.(\w+),/.exec((await read(`home/ida/${tag}/build.zig.zon`)) ?? '')?.[1];

  let r = await run(['bash', '-c', `cp -r ${LIB} ${L} && chown -R ${ida.uid}:${ida.gid} ${H} && chmod 755 ${H}`], { cwd: '/' });
  assert.equal(r.status, 0, `setup: ${out(r)}`);

  r = await init('shipped', '', 60);
  assert.equal(r.status, 0, `0032 zig init with the prebuilt maker: ${out(r)}`);
  assert.ok(r.stderr.includes(`info: ${LIB}/prebuilt/tools/maker.wasm init`), `0032 the first zig init in an empty cache runs the package's maker: ${out(r)}`);
  assert.equal(await named('shipped'), 'shipped', '0032 and it writes the project');
  r = await sh('ls .cache/zig/o 2>/dev/null | wc -l');
  assert.equal(r.stdout.trim(), '0', `0032 without compiling anything: ${out(r)}`);

  r = await init('copied', `ZIG_LIB_DIR=${L}`, 60);
  assert.ok(r.stderr.includes(`info: ${L}/prebuilt/tools/maker.wasm init`), `control: an unchanged copy of the lib directory still matches: ${out(r)}`);

  const files = (await read(`home/ida/lib/prebuilt/tools/maker.files`)) ?? '';
  assert.match(files, /^[0-9a-f]{32}\nprebuilt\/tools\/maker\.wasm\n(?:.+\n)*compiler\/Maker\.zig\n/, 'the list of what maker was built from');
  const relist = (text) => sh(`cat > lib/prebuilt/tools/maker.files <<'EOF'\n${text}EOF`);
  await relist(files.replace(/^[0-9a-f]{32}/, '0'.repeat(32)));
  r = await init('otherversion', `ZIG_LIB_DIR=${L}`);
  assert.equal(r.status, 0, `0032 with a maker of another zig version (its digest has the version in it), zig compiles its own: ${out(r)}`);
  assert.match(r.stderr, CACHE, `0032 and runs that one: ${out(r)}`);
  assert.equal(await named('otherversion'), 'otherversion', '0032 which works the same');
  assert.ok(r.memory > 0 && r.memory <= LIMIT_MIB, `0032 the compile stays within ${LIMIT_MIB} MiB: ${r.memory} MiB`);
  const same = await sh(`for f in .cache/zig/o/*/maker.wasm; do cmp $f lib/prebuilt/tools/maker.wasm && echo identical; stat -c %s $f; done`);
  console.log(`maker: compiled in the kernel against the prebuilt one: ${same.stdout.trim().split('\n').join(', ')} ${same.stderr.trim()}`);
  r = await init('again', `ZIG_LIB_DIR=${L}`, 60);
  assert.match(r.stderr, CACHE, `0032 the next time it is in the cache: ${out(r)}`);

  await relist(files);
  await write('home/ida/lib/compiler/Maker.zig', `${await read('home/ida/lib/compiler/Maker.zig')}\ncomptime {\n    @compileError("a changed Maker.zig");\n}\n`);
  r = await init('changed', `ZIG_LIB_DIR=${L}`);
  assert.notEqual(r.status, 0, `0032 with a changed source file, zig compiles that: ${out(r)}`);
  assert.match(r.stderr, /Maker\.zig:\d+:\d+: error: a changed Maker\.zig/, `0032 and not the prebuilt maker: ${out(r)}`);

  r = await init('debug', 'ZIG_DEBUG_CMD=1');
  assert.equal(r.status, 0, `0032 ZIG_DEBUG_CMD wants a debug build, which isn't shipped: ${out(r)}`);
  assert.match(r.stderr, CACHE, `0032 so zig compiles it: ${out(r)}`);

  console.log('maker: the shipped maker runs at once; another version, a changed source file or a debug build is compiled instead');
}
