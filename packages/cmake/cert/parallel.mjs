const TARGETS = ['one', 'two', 'three'];
const CMAKELISTS = [
  'cmake_minimum_required(VERSION 3.20)',
  'project(parallel LANGUAGES NONE)',
  `foreach(t ${TARGETS.join(' ')})`,
  '  add_custom_target(${t} ALL',
  '    COMMAND ${CMAKE_COMMAND} -E echo "${t} starts"',
  '    COMMAND ${CMAKE_COMMAND} -E echo "${t} ends")',
  'endforeach()',
  '',
].join('\n');

export default async function parallel(ctx) {
  const { assert } = ctx;
  await ctx.addUser({ name: 'builder' });
  const cwd = '/home/builder/parallel';
  const run = (argv) => ctx.run(argv, { cwd, user: 'builder' });
  await ctx.write(`${cwd}/CMakeLists.txt`, CMAKELISTS);
  const cfg = await run(['cmake', '-S', cwd, '-B', `${cwd}/b`]);
  assert.equal(cfg.status, 0, `configure: ${cfg.stdout}${cfg.stderr}`);
  const want = TARGETS.flatMap((t) => [`${t} starts`, `${t} ends`, `Built target ${t}`]).sort();
  for (const argv of [['--parallel', '2'], ['-j', '4'], ['--parallel'], ['--', '-j2']]) {
    const what = `cmake --build b ${argv.join(' ')}`;
    const r = await run(['cmake', '--build', `${cwd}/b`, ...argv]);
    assert.equal(r.status, 0, `${what}: ${r.stdout}${r.stderr}`);
    const got = r.stdout.split('\n').map((l) => l.replace(/^\[ *\d+%\] /, '')).filter((l) => / starts$| ends$|^Built target /.test(l)).sort();
    assert.deepEqual(got, want, `${what} prints each line once`);
  }
  console.log(`parallel: cmake --build with --parallel 2, -j 4, --parallel and -- -j2 prints each line of ${TARGETS.length} targets once`);
}
