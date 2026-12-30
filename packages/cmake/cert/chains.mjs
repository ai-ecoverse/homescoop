const SCRIPT = [
  'function(chain name want results)',
  '  execute_process(COMMAND ${ARGN} OUTPUT_VARIABLE out ERROR_VARIABLE err RESULTS_VARIABLE got)',
  '  string(SHA256 sum "${out}")',
  '  if(sum STREQUAL want AND got STREQUAL results AND err STREQUAL "")',
  '    message(STATUS "${name}: right")',
  '  else()',
  '    message(STATUS "${name}: wrong")',
  '  endif()',
  'endfunction()',
  'execute_process(COMMAND seq 200000 OUTPUT_VARIABLE all)',
  'string(SHA256 numbers "${all}")',
  'string(SHA256 word "word\\n")',
  'chain("one command" ${numbers} "0" seq 200000)',
  'chain("two commands" ${numbers} "0;0" seq 200000 COMMAND cat)',
  'chain("a first command that starts late" ${word} "0;0" sh -c "sleep 1 && echo word" COMMAND cat)',
  'chain("three commands" ${numbers} "0;0;0" seq 200000 COMMAND cat COMMAND cat)',
  '',
].join('\n');

export default async function chains(ctx) {
  const { assert } = ctx;
  await ctx.write('/tmp/chains.cmake', SCRIPT);
  const r = await ctx.run(['cmake', '-P', '/tmp/chains.cmake'], { cwd: '/tmp' });
  assert.equal(r.status, 0, `cmake -P: ${r.stdout}${r.stderr}`);
  const lines = r.stdout.trim().split('\n');
  const names = ['one command', 'two commands', 'a first command that starts late', 'three commands'];
  assert.equal(lines.length, names.length, r.stdout);
  for (const name of names) assert.ok(lines.includes(`-- ${name}: right`), `execute_process with several commands passes everything on between them: ${name}`);
  console.log(`chains: ${names.join(', ')}`);
}
