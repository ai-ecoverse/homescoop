export default async function cwd(ctx) {
  const { assert } = ctx;
  await ctx.addUser({ name: 'builder' });
  const dir = '/home/builder/cwd';
  await ctx.write(`${dir}/CMakeLists.txt`, 'cmake_minimum_required(VERSION 3.20)\nproject(here LANGUAGES NONE)\nmessage(STATUS "source ${CMAKE_SOURCE_DIR} binary ${CMAKE_BINARY_DIR}")\n');
  await ctx.write(`${dir}/where.cmake`, 'get_filename_component(a . ABSOLUTE)\nmessage(STATUS "script ${CMAKE_CURRENT_LIST_DIR} ${a}")\n');
  await ctx.write(`${dir}/b/keep`, '');
  for (const [at, argv, want] of [
    [dir, ['-P', 'where.cmake'], `script ${dir} ${dir}`],
    [dir, ['-B', 'one'], `source ${dir} binary ${dir}/one`],
    [dir, ['-S', '.', '-B', 'two'], `source ${dir} binary ${dir}/two`],
    [`${dir}/b`, ['..'], `source ${dir} binary ${dir}/b`],
    [dir, ['.'], `source ${dir} binary ${dir}`],
  ]) {
    const r = await ctx.run(['cmake', ...argv], { cwd: at, user: 'builder' });
    const what = `cmake ${argv.join(' ')} in ${at}`;
    assert.equal(r.status, 0, `${what}: ${r.stdout}${r.stderr}`);
    assert.ok(r.stdout.includes(`-- ${want}\n`), `${what}: ${want}: ${r.stdout}`);
  }
  console.log('cwd: cmake finds a script, a source and a build directory relative to the directory it starts in');
}
