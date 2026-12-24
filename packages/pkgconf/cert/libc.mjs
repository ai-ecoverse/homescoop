const NOTICES = 'node_modules/@ai-ecoverse/wasm-pkgconf/THIRD-PARTY-NOTICES.md';
const DIR = '/tmp/pkgconf-libc';
const WHAT = 'pkg-config --cflags --libs through Requires, --list-all, --print-requires and a version that is too old';

export default async function (ctx) {
  const { run, read, write, assert } = ctx;
  for (const [n, requires] of [[3, 'Requires: lib1 >= 1.0, lib2\n'], [1, ''], [2, '']]) {
    await write(`${DIR.slice(1)}/lib${n}.pc`, `prefix=/opt/x${n}\nName: lib${n}\nDescription: d\u00e9${n}\nVersion: 1.${n}.0\nLibs: -L\${prefix}/lib -lx${n}\nCflags: -I\${prefix}/include\n${requires}`);
  }
  const pc = async (...args) => {
    const r = await run(['pkg-config', ...args], { cwd: '/tmp', env: { PKG_CONFIG_PATH: DIR, PKG_CONFIG_LIBDIR: '/nonexistent' } });
    return [r.stdout.replace(/ +$/gm, ''), r.stderr, r.status];
  };
  assert.deepEqual(await pc('--cflags', '--libs', 'lib3'), ['-I/opt/x3/include -I/opt/x1/include -I/opt/x2/include -L/opt/x3/lib -lx3 -L/opt/x1/lib -lx1 -L/opt/x2/lib -lx2\n', '', 0], '--cflags --libs');
  const [all, err, status] = await pc('--list-all');
  assert.deepEqual([all.split('\n').filter((l) => l.startsWith('lib')), err, status], [[1, 2, 3].map((n) => `lib${n}                           lib${n} - d\u00e9${n}`), '', 0], '--list-all, in order');
  assert.deepEqual(await pc('--print-requires', 'lib3'), ['lib1 >= 1.0\nlib2\n', '', 0], '--print-requires');
  assert.deepEqual(await pc('--exists', '--print-errors', 'lib1 > 2'), ['', "Package dependency requirement 'lib1 > 2' could not be satisfied.\nPackage 'lib1' has version '1.1.0', required version is '> 2'\n", 1], 'a version that is too old');
  const heading = /^## (Emscripten \S+)/m.exec(await read(NOTICES))?.[1];
  assert.ok(heading === 'Emscripten 6.0.9', `THIRD-PARTY-NOTICES.md names ${heading}, not 6.0.9`);
  console.log(`${WHAT}; ${heading}`);
}
