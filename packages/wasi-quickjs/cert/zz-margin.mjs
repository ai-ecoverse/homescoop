const N = 100000;
const p = 'let p={};for(let i=0;i<N;i++)p=new Proxy(p,{});';
const a = 'let a=[];for(let i=0;i<N;i++)a=[a];';
const C = {
  brackets: 'eval("[".repeat(N)+"]".repeat(N))', calls: 'eval("f(".repeat(N)+")".repeat(N))', functions: 'eval("(function(){return ".repeat(N)+"1"+"})".repeat(N))', arrows: 'eval("()=>".repeat(N)+"1")', unary: 'eval("- ".repeat(N)+"1")', ternary: 'eval("1?".repeat(N)+"1"+":1".repeat(N))', blocks: 'eval("{".repeat(N)+"}".repeat(N))',
  get: `${p}p.x`, set: `${p}p.x=1`, has: `${p}"x" in p`, define: `${p}Object.defineProperty(p,"x",{value:1})`, remove: `${p}delete p.x`,
  flat: `${a}a.flat(Infinity)`, bwrite: `${a}bjson.write(a)`, parse: 'JSON.parse("[".repeat(N)+"]".repeat(N))', stringify: `${a}JSON.stringify(a)`, regexp: 'new RegExp("(".repeat(N)+")".repeat(N))', recursion: '(function f(){f()})()',
};
export default async function ({ run, assert }) {
  const version = (await run(['qjs', '-v'], { cwd: '/' })).stdout.trim();
  const X = { recursion: C.recursion, args: '(function f(a,b,c){return f(a,b,c)+1})(1,2,3)', method: 'class A{m(){return this.m()+1}}new A().m()', viaapply: '(function f(){f.apply(null,[])})()', viamap: '(function f(){[1].map(f)})()', getter: 'const o={get x(){return this.x}};o.x', tostring: 'const o={toString(){return ""+this}};""+o', arrows: C.arrows, ternary: C.ternary, blocks: C.blocks, define: C.define };
  const res = [];
  for (const [c, src] of Object.entries(X)) {
    const lasts = [];
    for (let round = 0; round < 3; round++) {
      let last = 0;
      for (let s = 288; s <= 448; s += 8) {
        const r = await run(['qjs', '--std', '--stack-size', String(s), '-e', `const N=${N};try{${src};print("returned")}catch(e){print("threw")}`], { cwd: '/' });
        if (r.status !== 0) break;
        last = s;
      }
      lasts.push(last);
    }
    res.push(`${c} ${lasts.join('/')}`);
  }
  let depth = '';
  for (const src of ['let n=0;(function f(){n++;f()})', 'let n=0;(function f(a,b,c){n++;return f(a,b,c)+1})']) depth += ` ${(await run(['qjs', '-e', `${src.replace(/;\(/, ';try{(')}(1,2,3)}catch{}print(n)`], { cwd: '/' })).stdout.trim()}`;
  console.log(`margin ${version}: ${res.join(', ')}; depth at 256:${depth}`);
  assert.equal(version, '0.19.0', `margin: ${version}`);
}
