const N = 100000;
const p = 'let p={};for(let i=0;i<N;i++)p=new Proxy(p,{});';
const a = 'let a=[];for(let i=0;i<N;i++)a=[a];';
const C = {
  brackets: 'eval("[".repeat(N)+"]".repeat(N))', calls: 'eval("f(".repeat(N)+")".repeat(N))', functions: 'eval("(function(){return ".repeat(N)+"1"+"})".repeat(N))', arrows: 'eval("()=>".repeat(N)+"1")', unary: 'eval("- ".repeat(N)+"1")', ternary: 'eval("1?".repeat(N)+"1"+":1".repeat(N))', blocks: 'eval("{".repeat(N)+"}".repeat(N))',
  get: `${p}p.x`, set: `${p}p.x=1`, has: `${p}"x" in p`, define: `${p}Object.defineProperty(p,"x",{value:1})`, remove: `${p}delete p.x`,
  flat: `${a}a.flat(Infinity)`, bwrite: `${a}bjson.write(a)`, parse: 'JSON.parse("[".repeat(N)+"]".repeat(N))', stringify: `${a}JSON.stringify(a)`, regexp: 'new RegExp("(".repeat(N)+")".repeat(N))', recursion: '(function f(){f()})()',
};
export default async function ({ run, assert }) {
  const res = [];
  for (const [c, src] of Object.entries(C)) {
    let last = 0;
    for (let s = 256; s <= 480; s += 32) {
      const r = await run(['qjs', '--std', '--stack-size', String(s), '-e', `const N=${N};try{${src};print("returned")}catch(e){print("threw")}`], { cwd: '/' });
      if (r.status !== 0) break;
      last = s;
    }
    res.push(`${c} ${last}`);
  }
  console.log(`margin: ${res.join(', ')}`);
  assert.fail(`margin: ${res.join(', ')}`);
}
