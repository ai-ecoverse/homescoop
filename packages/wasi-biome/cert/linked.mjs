export default async function ({ run, write, assert }) {
  const A = 'home/linked';
  const P = `/${A}`;
  const show = (r) => `rc=${r.status}\n${r.stdout}${r.stderr}`;
  await write(`${A}/package.json`, '{"name":"linked","private":true,"type":"module"}\n');
  await write(`${A}/biome.json`, '{\n  "linter": { "rules": { "nursery": { "noArrayReduce": "error" } } }\n}\n');
  await write(`${A}/src/count.js`, 'export const counts = (words) =>\n  words.reduce((acc, w) => {\n    acc[w] = (acc[w] ?? 0) + 1;\n    return acc;\n  }, {});\n');
  const ln = await run(['bash', '-c', 'ln -s src linked && test -L linked'], { cwd: P });
  assert.equal(ln.status, 0, `ln -s src linked: ${show(ln)}`);

  const all = await run(['biome', 'lint', '--colors=off', '.'], { cwd: P });
  assert.equal(all.status, 1, `biome lint . with nursery/noArrayReduce on: ${show(all)}`);
  assert.doesNotMatch(all.stderr, /unknown key `noArrayReduce`/, `nursery/noArrayReduce is a rule of this Biome (new in 2.6.10): ${show(all)}`);
  assert.match(all.stderr, /^src\/count\.js:2:9 lint\/nursery\/noArrayReduce /m, `biome lint . reports words.reduce in src/count.js: ${show(all)}`);
  assert.doesNotMatch(all.stderr, /linked\/count\.js/, `src/count.js, also reached through the symlinked directory linked, is reported under its own path only: ${show(all)}`);
  assert.match(all.stderr, /^Checked 3 files in .*\nFound 1 error\.$/m, `biome lint . checks package.json, biome.json and src/count.js once: ${show(all)}`);

  const via = await run(['biome', 'lint', '--colors=off', 'linked'], { cwd: P });
  assert.equal(via.status, 1, `biome lint linked: ${show(via)}`);
  assert.match(via.stderr, /^linked\/count\.js:2:9 lint\/nursery\/noArrayReduce /m, `biome lint linked reports the file under the path it was reached by: ${show(via)}`);
  assert.match(via.stderr, /^Checked 1 file in .*\nFound 1 error\.$/m, `biome lint linked checks one file: ${show(via)}`);
}
