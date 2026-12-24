const X = {
  "recursion": "(function f(){n++;f()})()",
  "args": "(function f(a,b,c){n++;return f(a,b,c)+1})(1,2,3)",
  "method": "class A{m(){n++;return this.m()+1}}new A().m()",
  "apply": "(function f(){n++;f.apply(null,[])})()",
  "call": "(function f(){n++;f.call(null)})()",
  "map": "(function f(){n++;[1].map(f)})()",
  "foreach": "(function f(){n++;[1].forEach(f)})()",
  "reduce": "(function f(){n++;[1,2].reduce(f)})()",
  "getter": "const o={get x(){n++;return this.x}};o.x",
  "setter": "const o={set x(v){n++;this.x=v}};o.x=1",
  "tostring": "const o={toString(){n++;return \"\"+this}};\"\"+o",
  "valueof": "const o={valueOf(){n++;return +this}};+o",
  "toprim": "const o={[Symbol.toPrimitive](){n++;return +this}};+o",
  "string": "const o={toString(){n++;return String(this)}};String(o)",
  "template": "const o={toString(){n++;return `${this}`}};`${o}`",
  "construct": "function F(){n++;new F()}new F()",
  "derived": "class A{constructor(){n++;new B()}}class B extends A{}new B()",
  "reflect": "function F(){n++;Reflect.construct(F,[])}new F()",
  "generator": "function* g(){n++;yield* g()}g().next()",
  "gennext": "function* g(){n++;g().next()}g().next()",
  "forof": "const it={[Symbol.iterator](){n++;for(const x of it);}};for(const x of it);",
  "spreadit": "const it={[Symbol.iterator](){n++;return [...it]}};[...it]",
  "replace": "(function f(){n++;return \"a\".replace(/a/,f)})()",
  "replstr": "(function f(){n++;return \"a\".replace(\"a\",f)})()",
  "sort": "(function f(){n++;[2,1].sort(f);return 0})()",
  "reviver": "(function f(){n++;return JSON.parse(\"1\",f)})()",
  "tojson": "const o={toJSON(){n++;return JSON.stringify(this)}};JSON.stringify(o)",
  "async": "(async function f(){n++;await f()})()",
  "bcall": "let f=function(){return 1};for(let i=0;i<1e5;i++){f=f.bind(null);Object.defineProperty(f,'name',{value:''})}f()",
  "bnew": "let f=function(){return 1};for(let i=0;i<1e5;i++){f=f.bind(null);Object.defineProperty(f,'name',{value:''})}new f()",
  "binst": "let f=function(){return 1};for(let i=0;i<1e5;i++){f=f.bind(null);Object.defineProperty(f,'name',{value:''})}({}) instanceof f",
  "proxycall": "const p=new Proxy(function(){},{apply(){n++;return p()}});p()",
  "tagged": "(function f(){n++;return f`x`})()",
  "defget": "const o={};Object.defineProperty(o,\"x\",{get(){n++;return o.x}});o.x",
  "instof": "const o={[Symbol.hasInstance](){n++;return 1 instanceof o}};1 instanceof o",
  "symspecies": "(function f(){n++;Array.from({length:1},f)})()",
  "regexec": "const r=/a/;r.exec=function(){n++;return r.test(\"a\")};r.test(\"a\")",
  "split": "const s={[Symbol.split](){n++;return \"a\".split(s)}};\"a\".split(s)"
};
export default async function ({ run, assert }) {
  const version = (await run(['qjs', '-v'], { cwd: '/' })).stdout.trim();
  const res = [];
  for (const [c, src] of Object.entries(X)) {
    let last = 0;
    for (let s = 160; s <= 480; s += 16) {
      const r = await run(['qjs', '--stack-size', String(s), '-e', 'let n=0;try{(()=>{' + src + '})()}catch{}'], { cwd: '/' });
      if (r.status === 70) break;
      last = s;
    }
    res.push(c + ' ' + last);
  }
  console.log('margin ' + version + ': ' + res.join(', '));
  if (version === '0.18.0') assert.fail('margin: ' + version);
}
