const KINDS = {
  getter: 'const o = { get x() { step(); return this.x } }; o.x',
  setter: 'const o = { set x(v) { step(); this.x = v } }; o.x = 1',
  toString: 'const o = { toString() { step(); return "" + this } }; "" + o',
  valueOf: 'const o = { valueOf() { step(); return +this } }; +o',
  toPrimitive: 'const o = { [Symbol.toPrimitive]() { step(); return +this } }; +o',
  hasInstance: 'const o = { [Symbol.hasInstance]() { step(); return 1 instanceof o } }; 1 instanceof o',
  new: 'function F() { step(); new F() } new F()',
  'Reflect.construct': 'function F() { step(); Reflect.construct(F, []) } new F()',
  'yield*': 'function* g() { step(); yield* g() } g().next()',
  'generator next()': 'function* g() { step(); g().next() } g().next()',
  iterator: 'const o = { [Symbol.iterator]() { step(); return [...o] } }; [...o]',
  apply: '(function f() { step(); f.apply(null, []) })()',
  map: '(function f() { step(); [1].map(f) })()',
  sort: '(function f() { step(); [2, 1].sort(f); return 0 })()',
  replace: '(function f() { step(); return "a".replace(/a/, f) })()',
  'RegExp exec': 'const r = /a/; r.exec = () => { step(); return r.test("a") }; r.test("a")',
  reviver: '(function f() { step(); return JSON.parse("1", f) })()',
  toJSON: 'const o = { toJSON() { step(); return JSON.stringify(this) } }; JSON.stringify(o)',
};
const FIT = 140;

export default async function (ctx) {
  const { run, assert } = ctx;
  const wrong = [];
  for (const [kind, src] of Object.entries(KINDS)) {
    const probe = (step, limit) => run(['qjs', '--stack-size', String(limit), '-e', `let n = 0; ${step}; try { (() => { ${src} })(); print("returned") } catch (e) { print(e === "enough" ? e : e.name) }`], { cwd: '/home' });
    for (const [label, step, limit, want] of [
      ['endless', 'const step = () => {}', 256, 'RangeError'],
      ['endless with 280 KiB', 'const step = () => {}', 280, 'RangeError'],
      [`${FIT} deep`, `const step = () => { if (++n === ${FIT}) throw "enough" }`, 256, 'enough'],
    ]) {
      const r = await probe(step, limit);
      if (r.status !== 0 || r.stdout !== `${want}\n`) wrong.push(`${kind}, ${label}: rc=${r.status} ${r.stdout.trim()}${r.stderr.trim().split('\n')[0]}`);
    }
  }
  assert.equal(wrong.length, 0, `reentry (0006): ${wrong.length} wrong: ${wrong.join('; ')}`);
  console.log(`reentry: endless recursion through ${Object.keys(KINDS).length} kinds of call from C into JavaScript throws a RangeError a script can catch, at the default 256 KiB and at 280, and ${FIT} levels of each work`);
}
