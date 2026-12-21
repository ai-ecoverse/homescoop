export default async function (ctx) {
  const { run, assert } = ctx;
  const out = (label, r) => `${label}: rc=${r.status}\n--- stdout\n${String(r.stdout).slice(0, 900)}\n--- stderr\n${String(r.stderr).slice(0, 600)}`;
  const chain = 'let p = {}, q = function () { return 1 };\nfor (let i = 0; i < 1e5; i++) { p = new Proxy(p, {}); q = new Proxy(q, {}); }';
  const loop = 'for (const [k, g] of Object.entries(rows)) { try { g(); console.log(k, "returned"); } catch (e) { console.log(k, String(e)); } }';
  const deep = [
    chain,
    'const rows = {',
    '  get: () => p.x,',
    '  set: () => { p.x = 1; },',
    '  has: () => "x" in p,',
    '  deleteProperty: () => delete p.x,',
    '  ownKeys: () => Reflect.ownKeys(p),',
    '  apply: () => q(),',
    '  construct: () => new q(),',
    '  getOwnPropertyDescriptor: () => Object.getOwnPropertyDescriptor(p, "x"),',
    '  defineProperty: () => Object.defineProperty(p, "y", { value: 1 }),',
    '  setPrototypeOf: () => Object.setPrototypeOf(p, null),',
    '};',
    loop,
  ].join('\n');
  const traps = ['get', 'set', 'has', 'deleteProperty', 'ownKeys', 'apply', 'construct', 'getOwnPropertyDescriptor', 'defineProperty', 'setPrototypeOf'];
  let r = await run(['qjs', '-e', deep], { cwd: '/home' });
  assert.equal(r.status, 0, out('deep proxies (0005)', r));
  assert.equal(r.stdout, traps.map((k) => `${k} RangeError: Maximum call stack size exceeded\n`).join(''), out('deep proxies (0005)', r));

  const works = [
    'let t = {}, p = t, q = function (a) { return a * 2 };',
    'for (let i = 0; i < 300; i++) { p = new Proxy(p, {}); q = new Proxy(q, {}); }',
    'p.x = 21;',
    'Object.defineProperty(p, "y", { value: 2, enumerable: true, configurable: true });',
    'const d = Object.getOwnPropertyDescriptor(p, "x");',
    'console.log(t.x, p.x, "x" in p, Reflect.ownKeys(p).join(), d.value, delete p.y, Object.keys(t).join(), q(21), typeof new q(1), Object.setPrototypeOf(p, null) === p, Object.getPrototypeOf(t));',
  ].join('\n');
  r = await run(['qjs', '-e', works], { cwd: '/home' });
  assert.equal(r.status, 0, out('proxies 300 deep', r));
  assert.equal(r.stdout, '21 21 true x,y 21 true x 42 object true null\n', out('proxies 300 deep', r));
  console.log('deep-proxy: get, set, has, deleteProperty, ownKeys, apply, construct, getOwnPropertyDescriptor, defineProperty and setPrototypeOf through 100,000 nested proxies throw RangeError instead of ending the process; 300 nested proxies forward every one');
}
