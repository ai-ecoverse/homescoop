export default async function (ctx) {
  const { run, assert } = ctx;
  const out = (label, r) => `${label}: rc=${r.status}\n--- stdout\n${String(r.stdout).slice(0, 900)}\n--- stderr\n${String(r.stderr).slice(0, 600)}`;
  const deep = [
    'let f = function () { return 1 };',
    'for (let i = 0; i < 1e5; i++) { f = f.bind(null); Object.defineProperty(f, "name", { value: "" }); }',
    'const rows = { call: () => f(), construct: () => new f(), instanceof: () => ({}) instanceof f };',
    'for (const [k, g] of Object.entries(rows)) { try { g(); console.log(k, "returned"); } catch (e) { console.log(k, String(e)); } }',
  ].join('\n');
  let r = await run(['qjs', '-e', deep], { cwd: '/home' });
  assert.equal(r.status, 0, out('deep bound functions (0005)', r));
  assert.equal(r.stdout, ['call', 'construct', 'instanceof'].map((k) => `${k} RangeError: Maximum call stack size exceeded\n`).join(''), out('deep bound functions (0005)', r));

  const works = [
    'function C(x, y) { if (!new.target) return [x, y]; this.x = x; }',
    'let f = C.bind(null, 7);',
    'for (let i = 0; i < 299; i++) f = f.bind(null);',
    'const o = new f(8);',
    'console.log(o.x, o instanceof f, o instanceof C, ({}) instanceof f, f(9).join(), f.name.length, f.length);',
  ].join('\n');
  r = await run(['qjs', '-e', works], { cwd: '/home' });
  assert.equal(r.status, 0, out('300 chained bound functions', r));
  assert.equal(r.stdout, '7 true true false 7,9 1801 1\n', out('300 chained bound functions', r));
  console.log('deep-bound: calling, constructing and instanceof through 100,000 chained bound functions throw RangeError instead of ending the process; a chain of 300 works');
}
