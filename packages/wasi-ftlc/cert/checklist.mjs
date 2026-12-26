export default async function (ctx) {
  const { run, write, assert } = ctx;
  const version = ctx.installed[0].homescoop.upstream;
  const D = '/home/ftlc';
  const sh = (script) => run(['bash', '-c', script], { cwd: D });
  const out = (r) => `rc=${r.status}\n--- stdout\n${r.stdout.slice(0, 800)}\n--- stderr\n${r.stderr.slice(0, 800)}`;

  await write(`${D}/hello.c`, '#include <stdio.h>\nint main(int c, char **v) { printf("hello %s\\n", c > 1 ? v[1] : "slicc"); return 3; }\n');

  const ver = await sh('ftlc --version');
  assert.equal(ver.status, 0, out(ver));
  assert.ok(ver.stdout.startsWith(`ftlc ${version} (wasm32-wasi`), out(ver));

  // The line FTLC's installer ends with.
  const hello = await sh('ftlc hello.c && ./a.out');
  assert.equal(hello.status, 3, out(hello));
  assert.equal(hello.stdout, 'hello slicc\n', out(hello));
  const args = await sh('./a.out "two words" | cat; stat -c %A a.out');
  assert.equal(args.stdout, 'hello two words\n-rwxr-xr-x\n', out(args));

  await write(`${D}/main.cpp`, `#include <algorithm>
#include <filesystem>
#include <iostream>
#include <map>
#include <stdexcept>
#include <string>
#include <vector>
int total(const std::vector<int>&);
int main() {
  std::vector<int> v{3, 1, 2};
  std::ranges::sort(v);
  for (int i : v) std::cout << i << ' ';
  std::map<std::string, int> m{{"a", 1}};
  try { std::cout << m.at("z"); } catch (const std::out_of_range&) { std::cout << "caught "; }
  std::string line;
  std::getline(std::cin, line);
  std::cout << total(v) << ' ' << line << ' ' << std::filesystem::current_path().string() << '\\n';
}
`);
  await write(`${D}/total.cpp`, '#include <numeric>\n#include <vector>\nint total(const std::vector<int>& v) { return std::accumulate(v.begin(), v.end(), 0); }\n');
  const want = `1 2 3 caught 6 from stdin ${D}\n`;
  for (const [what, build] of [
    ['-O3, two sources', 'ftlc -std=c++23 -O3 main.cpp total.cpp -o p3 && echo from stdin | ./p3'],
    ['-O0, objects', 'ftlc -std=c++23 -O0 -c main.cpp -o main.o && ftlc -std=c++23 -c total.cpp -o total.o && ftlc main.o total.o -o p0 && echo from stdin | ./p0'],
  ]) {
    const r = await sh(build);
    assert.equal(r.status, 0, `${what}: ${out(r)}`);
    assert.equal(r.stdout, want, `${what}: ${out(r)}`);
  }

  await write(`${D}/bad.c`, 'int main(void) { return x; }\n');
  const bad = await sh('ftlc bad.c -o bad');
  assert.equal(bad.status, 1, out(bad));
  assert.match(bad.stderr, /^bad\.c:1:25: error: use of undeclared identifier 'x'$/m);
  assert.equal((await sh('test -e bad')).status, 1, 'an output was written despite the error');

  const refused = await sh('ftlc run hello.c');
  assert.equal(refused.status, 1, out(refused));
  assert.match(refused.stderr, /run: not available for wasm32-wasi/);
  console.log(`checklist: ftlc ${version} compiles, links and reports errors; its programs run by path`);
}
