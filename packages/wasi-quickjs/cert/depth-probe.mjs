export default async function (ctx) {
  const { run, assert } = ctx;
  const version = (ctx.installed || []).find((m) => m.name === ctx.npmName)?.version || 'unknown';
  const bind = 'let f = function () { return 1 }; for (let i = 0; i < N; i++) { f = f.bind(null); Object.defineProperty(f, "name", { value: "" }); }';
  const prox = 'let p = {}, q = function () { return 1 }; for (let i = 0; i < N; i++) { p = new Proxy(p, {}); q = new Proxy(q, {}); }';
  const nest = 'let a = []; for (let i = 0; i < N; i++) a = [a];';
  const rows = {
    jsCalls: 'function g(k) { return k ? 1 + g(k - 1) : 0 } g(N)',
    jsonParse: 'JSON.parse("[".repeat(N) + "]".repeat(N))',
    arrays: 'eval("[".repeat(N) + "]".repeat(N))',
    parens: 'eval("(".repeat(N) + "1" + ")".repeat(N))',
    calls: 'globalThis.h = () => 0; eval("h(".repeat(N) + ")".repeat(N))',
    members: 'globalThis.o = {}; eval("o" + "[o".repeat(N) + "]".repeat(N))',
    templates: 'eval("`${".repeat(N) + "1" + "}`".repeat(N))',
    objects: 'eval("(" + "{a:".repeat(N) + "1" + "}".repeat(N) + ")")',
    functions: 'eval("(function () { return ".repeat(N) + "1" + " })".repeat(N))',
    arrows: 'eval("() => ".repeat(N) + "1")',
    declarations: 'eval("function f() {".repeat(N) + "}".repeat(N))',
    unary: 'eval("!".repeat(N) + "1")',
    ternary: 'eval("1 ? ".repeat(N) + "1" + " : 1".repeat(N))',
    blocks: 'eval("{".repeat(N) + "}".repeat(N))',
    ifs: 'eval("if (1) ".repeat(N) + ";")',
    boundCall: `${bind} f()`,
    boundNew: `${bind} new f()`,
    boundInstanceof: `${bind} ({}) instanceof f`,
    proxyGet: `${prox} p.x`,
    proxySet: `${prox} p.x = 1`,
    proxyHas: `${prox} "x" in p`,
    proxyDelete: `${prox} delete p.x`,
    proxyOwnKeys: `${prox} Reflect.ownKeys(p)`,
    proxyApply: `${prox} q()`,
    proxyConstruct: `${prox} new q()`,
    proxyGetOwnPropertyDescriptor: `${prox} Object.getOwnPropertyDescriptor(p, "x")`,
    proxyDefineProperty: `${prox} Object.defineProperty(p, "y", { value: 1 })`,
    proxySetPrototypeOf: `${prox} Object.setPrototypeOf(p, null)`,
    flat: `${nest} a.flat(Infinity)`,
    bjsonWrite: `${nest} bjson.write(a)`,
    bjsonRead: 'const v = new Uint8Array(bjson.write([]))[0]; const u = new Uint8Array(6 + 2 * N); u.set([v, 255, 255, 255, 255, 0]); for (let i = 0; i < N - 1; i++) u.set([9, 1], 6 + 2 * i); u.set([9, 0], 4 + 2 * N); bjson.read(u.buffer, 0, u.length)',
  };
  const probe = async (row, n, stack) => {
    const code = `const N = ${n}; try { ${rows[row]}; print("ok") } catch (e) { print("caught " + e.name) }`;
    const r = await run(['qjs', '--std', ...(stack ? ['--stack-size', String(stack)] : []), '-e', code], { cwd: '/home' });
    if (r.status === 70) return 'trap';
    if (r.status === 0 && r.stdout.startsWith('ok')) return 'ok';
    if (r.status === 0 && r.stdout.startsWith('caught')) return r.stdout.trim();
    return `other rc=${r.status} ${String(r.stdout).slice(0, 60)} ${String(r.stderr).slice(0, 60)}`;
  };
  const firstFailure = async (row, stack) => {
    let lo = 1;
    let hi = 8;
    let at = await probe(row, hi, stack);
    while (at === 'ok' && hi < 131072) {
      lo = hi;
      hi *= 2;
      at = await probe(row, hi, stack);
    }
    if (at === 'ok') return { n: null, at };
    while (hi - lo > Math.max(1, Math.floor(lo / 100))) {
      const mid = (lo + hi) >> 1;
      const c = await probe(row, mid, stack);
      if (c === 'ok') lo = mid;
      else {
        hi = mid;
        at = c;
      }
    }
    return { n: hi, at };
  };
  const sizes = [256, 288, 320, 352, 384, 416, 448, 512, 576, 640, 768, 1024, 1536, 2048];
  const t0 = Date.now();
  for (const row of Object.keys(rows)) {
    const f = await firstFailure(row, 0);
    let line = `depth-probe: ${version} ${row}: first failure ${f.at} at ${f.n ?? '>131072'}`;
    if (version !== '0.18.0-2') {
      let lo = -1;
      let hi = sizes.length;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        const c = await probe(row, 100000, sizes[mid]);
        if (c === 'trap') hi = mid;
        else lo = mid;
      }
      line += `; at 100000 deep --stack-size throws up to ${lo >= 0 ? sizes[lo] : '<256'} KiB, traps from ${hi < sizes.length ? sizes[hi] : '>2048'} KiB`;
    }
    console.log(line);
  }
  console.log(`depth-probe: ${version} done in ${Math.round((Date.now() - t0) / 1000)} s`);
  if (version === '0.18.0-2') assert.fail('depth probe: 0.18.0-2 measured');
}
