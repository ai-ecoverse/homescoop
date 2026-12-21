export default async function (ctx) {
  const { run, assert } = ctx;
  const out = (label, r) => `${label}: rc=${r.status}\n--- stdout\n${String(r.stdout).slice(0, 900)}\n--- stderr\n${String(r.stderr).slice(0, 600)}`;
  const make = [
    'import * as bjson from "qjs:bjson";',
    'const version = new Uint8Array(bjson.write([]))[0];',
    'const arrays = (n) => { const u = new Uint8Array(6 + 2 * n); u.set([version, 255, 255, 255, 255, 0]); for (let i = 0; i < n - 1; i++) u.set([9, 1], 6 + 2 * i); u.set([9, 0], 4 + 2 * n); return u.buffer; };',
    'const objects = (n) => { const u = new Uint8Array(11 + 3 * n); u.set([version, 255, 255, 255, 255, 1, 1, 2, 97]); for (let i = 0; i < n; i++) u.set([8, 1, 2], 9 + 3 * i); u.set([8, 0], 9 + 3 * n); return u.buffer; };',
  ].join('\n');
  const deep = [
    make,
    'let a = [], o = {};',
    'for (let i = 0; i < 1e5; i++) { a = [a]; o = { a: o }; }',
    'const ra = arrays(1e5), ro = objects(1e5);',
    'const rows = {',
    '  writeArrays: () => bjson.write(a),',
    '  writeObjects: () => bjson.write(o),',
    '  readArrays: () => bjson.read(ra, 0, ra.byteLength),',
    '  readObjects: () => bjson.read(ro, 0, ro.byteLength),',
    '};',
    'for (const [k, g] of Object.entries(rows)) { try { g(); console.log(k, "returned"); } catch (e) { console.log(k, String(e)); } }',
  ].join('\n');
  let r = await run(['qjs', '-e', deep], { cwd: '/home' });
  assert.equal(r.status, 0, out('deep bjson (0005)', r));
  assert.equal(r.stdout, ['writeArrays', 'writeObjects', 'readArrays', 'readObjects'].map((k) => `${k} RangeError: Maximum call stack size exceeded\n`).join(''), out('deep bjson (0005)', r));

  r = await run(['qjs', '-e', 'import * as bjson from "qjs:bjson"; let a = []; for (let i = 0; i < 1e4; i++) a = [a]; try { bjson.write(a); console.log("returned"); } catch (e) { console.log(String(e)); }'], { cwd: '/home' });
  assert.equal(r.status, 0, out('bjson.write of 10,000 nested arrays (0005)', r));
  assert.equal(r.stdout, 'RangeError: Maximum call stack size exceeded\n', out('bjson.write of 10,000 nested arrays (0005)', r));

  const works = [
    make,
    'const depth = (v) => { let d = 0; while (v && typeof v === "object") { d++; v = Array.isArray(v) ? v[0] : v.a; } return d; };',
    'let a = [], o = {};',
    'for (let i = 0; i < 1000; i++) { a = [a]; o = { a: o }; }',
    'const wa = bjson.write(a), wo = bjson.write(o);',
    'const ra = arrays(1000), ro = objects(1000);',
    'console.log(depth(bjson.read(wa, 0, wa.byteLength)), depth(bjson.read(wo, 0, wo.byteLength)), depth(bjson.read(ra, 0, ra.byteLength)), depth(bjson.read(ro, 0, ro.byteLength)));',
  ].join('\n');
  r = await run(['qjs', '-e', works], { cwd: '/home' });
  assert.equal(r.status, 0, out('bjson 1000 deep', r));
  assert.equal(r.stdout, '1001 1001 1000 1001\n', out('bjson 1000 deep', r));
  console.log('deep-bjson: bjson.write and bjson.read of arrays and objects nested 100,000 deep throw RangeError instead of ending the process, 10,000 nested arrays throw in bjson.write as upstream; 1,000 levels round-trip');
}
