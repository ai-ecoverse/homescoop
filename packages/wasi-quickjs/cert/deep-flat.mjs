export default async function (ctx) {
  const { run, assert } = ctx;
  const out = (label, r) => `${label}: rc=${r.status}\n--- stdout\n${String(r.stdout).slice(0, 900)}\n--- stderr\n${String(r.stderr).slice(0, 600)}`;
  const deep = [
    'let a = [];',
    'for (let i = 0; i < 1e5; i++) a = [a];',
    'const rows = { infinity: () => a.flat(Infinity), depth: () => a.flat(1e5) };',
    'for (const [k, g] of Object.entries(rows)) { try { g(); console.log(k, "returned"); } catch (e) { console.log(k, String(e)); } }',
  ].join('\n');
  let r = await run(['qjs', '-e', deep], { cwd: '/home' });
  assert.equal(r.status, 0, out('deep flat (0005)', r));
  assert.equal(r.stdout, 'infinity RangeError: Maximum call stack size exceeded\ndepth RangeError: Maximum call stack size exceeded\n', out('deep flat (0005)', r));

  const works = [
    'let a = [1];',
    'for (let i = 0; i < 1100; i++) a = [a, i];',
    'const all = a.flat(Infinity);',
    'console.log(all.length, all[0], all[1100], JSON.stringify(a.flat(1099)[0]), a.flat(1100).length);',
  ].join('\n');
  r = await run(['qjs', '-e', works], { cwd: '/home' });
  assert.equal(r.status, 0, out('flat 1100 deep', r));
  assert.equal(r.stdout, '1101 1 1099 [1] 1101\n', out('flat 1100 deep', r));
  console.log('deep-flat: flat(Infinity) and flat(100000) of arrays nested 100,000 deep throw RangeError instead of ending the process; 1,100 levels flatten');
}
