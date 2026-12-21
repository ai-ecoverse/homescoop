export default async function (ctx) {
  const { run, assert } = ctx;
  const out = (label, r) => `${label}: rc=${r.status}\n--- stdout\n${String(r.stdout).slice(0, 900)}\n--- stderr\n${String(r.stderr).slice(0, 600)}`;
  const loop = 'for (const [k, f] of Object.entries(rows)) { try { f(); console.log(k, "returned"); } catch (e) { console.log(k, String(e)); } }';
  const deep = [
    'const n = 1e5;',
    'const rows = {',
    '  arrays: () => eval("[".repeat(n) + "]".repeat(n)),',
    '  parens: () => eval("(".repeat(n) + "1" + ")".repeat(n)),',
    '  calls: () => eval("f(".repeat(n) + ")".repeat(n)),',
    '  members: () => eval("o" + "[o".repeat(n) + "]".repeat(n)),',
    '  templates: () => eval("`${".repeat(n) + "1" + "}`".repeat(n)),',
    '  unary: () => eval("!".repeat(n) + "1"),',
    '  ternary: () => eval("1 ? ".repeat(n) + "1" + " : 1".repeat(n)),',
    '  blocks: () => eval("{".repeat(n) + "}".repeat(n)),',
    '  ifs: () => eval("if (1) ".repeat(n) + ";"),',
    '};',
    loop,
  ].join('\n');
  const names = ['arrays', 'parens', 'calls', 'members', 'templates', 'unary', 'ternary', 'blocks', 'ifs'];
  let r = await run(['qjs', '-e', deep], { cwd: '/home' });
  assert.equal(r.status, 0, out('deep eval (0005)', r));
  assert.equal(r.stdout, names.map((k) => `${k} RangeError: Maximum call stack size exceeded\n`).join(''), out('deep eval (0005)', r));

  const masked = [
    'const n = 1e5;',
    'const rows = {',
    '  objects: () => eval("(" + "{a:".repeat(n) + "1" + "}".repeat(n) + ")"),',
    '  functions: () => eval("(function () { return ".repeat(n) + "1" + " })".repeat(n)),',
    '  arrows: () => eval("() => ".repeat(n) + "1"),',
    '  declarations: () => eval("function f() {".repeat(n) + "}".repeat(n)),',
    '};',
    loop,
  ].join('\n');
  r = await run(['qjs', '-e', masked], { cwd: '/home' });
  assert.equal(r.status, 0, out('deep eval, parser errors (0005)', r));
  assert.match(
    r.stdout,
    /^objects (?:RangeError: Maximum call stack size exceeded|SyntaxError: invalid property name)\nfunctions (?:RangeError: Maximum call stack size exceeded|SyntaxError: missing formal parameter)\narrows (?:RangeError: Maximum call stack size exceeded|SyntaxError: missing formal parameter)\ndeclarations (?:RangeError: Maximum call stack size exceeded|SyntaxError: missing formal parameter)\n$/,
    out('deep eval, parser errors (0005)', r),
  );

  r = await run(['qjs', '-e', 'try { eval("[".repeat(1000) + "]".repeat(1000)); console.log("returned"); } catch (e) { console.log(String(e)); }'], { cwd: '/home' });
  assert.equal(r.status, 0, out('eval of 1,000 nested arrays (0005)', r));
  assert.equal(r.stdout, 'RangeError: Maximum call stack size exceeded\n', out('eval of 1,000 nested arrays (0005)', r));

  const works = [
    'const a = eval("[".repeat(190) + "]".repeat(190));',
    'const o = eval("(" + "{a:".repeat(190) + "1" + "}".repeat(190) + ")");',
    'let f = eval("(function () { return ".repeat(76) + "1" + " })".repeat(76));',
    'for (let i = 0; i < 76; i++) f = f();',
    'console.log(JSON.stringify(a).length, JSON.stringify(o).length, f,',
    '  eval("(".repeat(190) + "7" + ")".repeat(190)),',
    '  eval("!".repeat(2400) + "1"),',
    '  eval("{".repeat(780) + "6" + "}".repeat(780)),',
    '  eval("`${".repeat(180) + "5" + "}`".repeat(180)));',
  ].join('\n');
  r = await run(['qjs', '-e', works], { cwd: '/home' });
  assert.equal(r.status, 0, out('eval nested 180 to 2,400 deep', r));
  assert.equal(r.stdout, '380 1141 1 7 true 6 5\n', out('eval nested 180 to 2,400 deep', r));
  console.log('deep-eval: source nested 100,000 deep in eval throws RangeError (or the parser\'s SyntaxError) instead of ending the process, 1,000 nested arrays throw as upstream; 190 levels of brackets, 180 templates, 76 nested functions, 780 blocks and 2,400 unary operators parse and run');
}
