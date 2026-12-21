export default async function (ctx) {
  const { run, read, assert, npmName } = ctx;
  const manifest = JSON.parse(await read(`/node_modules/${npmName}/package.json`));
  assert.equal(manifest.engines?.['slicc-kernel'], '>=1.206.0', `engines: ${JSON.stringify(manifest.engines)}`);
  for (const argv of [['bash', '--version'], ['bash', '-c', 'echo ran'], ['sh', '-c', 'echo ran']]) {
    const r = await run(argv, { cwd: '/tmp' });
    assert.equal(r.status, 126, `${argv.join(' ')} on slicc-kernel 1.205.13, below the engines floor: rc ${r.status} ${JSON.stringify(r.stdout + r.stderr)}`);
    assert.equal(r.stdout, '', `${argv.join(' ')} ran on a kernel below the floor: ${JSON.stringify(r.stdout)}`);
    assert.equal(r.stderr, `${argv[0]}: ${npmName}@${manifest.version} needs slicc-kernel >=1.206.0; this kernel is 1.205.13\n`, `${argv.join(' ')}: the kernel refuses bash by its engines`);
  }
  console.log(`floor: on slicc-kernel 1.205.13 bash --version, bash -c and sh -c are refused with rc 126 and "needs slicc-kernel >=1.206.0" (${npmName}@${manifest.version})`);
}
