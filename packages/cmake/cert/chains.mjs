const SCRIPT = [
  'function(chain want results)',
  '  execute_process(COMMAND ${ARGN} OUTPUT_VARIABLE out ERROR_VARIABLE err RESULTS_VARIABLE got)',
  '  string(SHA256 sum "${out}")',
  '  if(sum STREQUAL want AND got STREQUAL results AND err STREQUAL "")',
  '    message(STATUS "right")',
  '  else()',
  '    message(STATUS "wrong")',
  '  endif()',
  'endfunction()',
  'execute_process(COMMAND seq 200000 OUTPUT_VARIABLE all)',
  'string(SHA256 numbers "${all}")',
  'string(SHA256 word "word\\n")',
  '',
].join('\n');
const ROWS = {
  'one command': ['chain(${numbers} "0" seq 200000)'],
  'two commands': ['chain(${numbers} "0;0" seq 200000 COMMAND cat)'],
  'a first command that starts late': ['chain(${word} "0;0" sh -c "sleep 1 && echo word" COMMAND cat)'],
  'three commands': ['chain(${numbers} "0;0;0" seq 200000 COMMAND cat COMMAND cat)'],
  'four commands that end together, 20 times': Array(20).fill('chain(${word} "0;0;0;0" sh -c "sleep 0.1 && echo word" COMMAND cat COMMAND cat COMMAND cat)'),
};

export default async function chains(ctx) {
  const { assert } = ctx;
  for (const [name, lines] of Object.entries(ROWS)) {
    await ctx.write('/tmp/chains.cmake', `${SCRIPT}${lines.join('\n')}\n`);
    const r = await ctx.run(['cmake', '-P', '/tmp/chains.cmake'], { cwd: '/tmp' });
    assert.equal(r.status, 0, `cmake -P: ${name}: ${r.stdout}${r.stderr}`);
    assert.equal(r.stdout, '-- right\n'.repeat(lines.length), `execute_process with several commands passes everything on between them: ${name}`);
  }
  console.log(`chains: ${Object.keys(ROWS).join(', ')}`);
}
