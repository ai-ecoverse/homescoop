const AT_LEAST = { libarchive: '3.8.12', liblzma: '5.8.5', zstd: '1.6.0', expat: '2.11.0' };
const NAME = 'Grüße 日本.txt';
const OWN = [
  ['tar.gz', 'czf'],
  ['tar.bz2', 'cjf'],
  ['tar.xz', 'cJf'],
  ['tar.zst', 'cf', '--zstd'],
  ['zip', 'cf', '--format=zip'],
  ['7z', 'cf', '--format=7zip'],
];
const OTHERS = {
  'other.tar.gz': 'H4sIAAAAAAACA+2WPQ6CMBiGO3OKGnfpD22P4DnAECEaSEpJuImLiZObR3DjLpzDAovpgDGxqOF7lkJggDx5v+81Ok1D5BdCiBIC96fFPccbKigTknHJCCaUKiUQFmgG6srE2n6KLksz9d6r5+7P/Qmm97/V7b29pLg7XbvzbWMa82n/MiIT/qnrXyqhECbg3zv7UX2AgEUy5F/XxabKvjf/GXfyzynnkP85WK/CJC/CKgvSXVZiHRcwChaX/6pOfHbAIf/knf5nLyn0v9n8H/Pi8FP9P7KNEWHmeS+B/6f8N179yyia8s/c/Nt5Aft/DhpY9wAAAIvkATd0+xAAFgAA',
  'other.tar.bz2': 'QlpoOTFBWSZTWWq/yxIAAW1/vdOQAEBoAf+AAKADmHrtnkAAhIYEAAQIAAEQAggwARhoMaGhoAMhoAAAAAMlHpJp6gaaZNNDEaGIaaGgBJImhNqTxE09T0nqZDaTQ0yepoH6pLihY8rOD3aC4amwWZVjAzxJI7L576bswC4ipQlOJL24W2QBaQU9WDOZ4KZPFcYWufMuMcPms+vWBtYmYf1qyIkrXWC1TAkqxbRMIPLHfv4OjSKgWcTkLDc4rExe0BNXjQKhhPAhPa8YVUHUYJ2lAoKF4lGq+CgLgY4rFAwM34wDRwBuCydBhYzi2ZLl35bauecyPSILzBQFr0C3CuFV25c+ZNWJiIL31C13EpOzQNJ0Do0Z9MiRnF+fryREvlQI/xdyRThQkGq/yxI=',
  'other.tar.xz': '/Td6WFoAAATm1rRGBMDtAYAsIQEcAAAAAAAAADhvhangFf8A5V0AOhyI4KQu/X4/G5XcLBQJNRn9siPpZBGZOUVZDAG+G64rvRkZe0DNxhDXXBJ28QkOJA/4xSPraBPLlR8OcVZUyNd83hOY/9p0zrM8huowwE9cpOIvpLe9GMOMLm+nzEVjVGnpQkkxn9Y+n4mhKJGZOwWfUf2YUrY5gnbUKmrcRQ2DsX+R0nRH0DrC1P/sMEhW5OUOXGJdkcfq6BOTvXfoTOCJnWO2dJ30ugAQIt1yj8X/VeOFy9J9/cfoQypKNi6mMVEmM5cc2Ize5Y0z/xpNrOU18Sr8O3D1rbxKQaubQyNnKSXjxwAAAAB9tJKT84ez6wABiQKALAAAEsskXLHEZ/sCAAAAAARZWg==',
  'other.tar.zst': 'KLUv/WQAFcUGALJIHR3A6/9w/QDP/Gyxcryo20TAlusFKYlImdLm4VhxKVF/dETkeGE3wcyl8d5tB/RMg7KjIBJQnjaXowXCe/6eU55hQnSBpHnjR+hNwBrVwZqySspYUtiF0WKr49DupUZ9oH3ej9G9uR18Dr7zd+7l/9jd26SkNSUg8DAqSPIO4OWHdflT75jqEDmYXXYbHoBlX1JhU8KMYoBRhAY9uQYDYt5lihZYd2BqGEPNdvgO+FQDKAD6XqF/jIFVN4QNnS7IBiAsCaQMrJEYcUD4g6kXQARcZ6dQBNKFUbo=',
  'other.zip': 'UEsDBAoAAAAAAIAYIlwAAAAAAAAAAAAAAAAFAAAAdHJlZS9QSwMECgAAAAAAgBgiXB/2WOwIAAAACAAAABcAAAB0cmVlL0dyw7zDn2Ug5pel5pysLnR4dGdyw7zDn2UKUEsDBAoAAAAAAIAYIlwQqcmpEwAAABMAAAALAAAAdHJlZS9ydW4uc2gjIS9iaW4vc2gKZWNobyByYW4KUEsDBAoAAAAAAIAYIlwAAAAAAAAAAAAAAAAJAAAAdHJlZS9zdWIvUEsDBAoAAAAAAIAYIlwfCOpGAgAAAAIAAAAKAAAAdHJlZS9zdWIveHgKUEsDBAoAAAAAAIAYIlxTSktoBgAAAAYAAAAJAAAAdHJlZS9saW5rcnVuLnNoUEsBAh4DCgAAAAAAgBgiXAAAAAAAAAAAAAAAAAUAAAAAAAAAAAAQAO1BAAAAAHRyZWUvUEsBAh4DCgAAAAAAgBgiXB/2WOwIAAAACAAAABcAAAAAAAAAAQAAAKCBIwAAAHRyZWUvR3LDvMOfZSDml6XmnKwudHh0UEsBAh4DCgAAAAAAgBgiXBCpyakTAAAAEwAAAAsAAAAAAAAAAQAAAO2BYAAAAHRyZWUvcnVuLnNoUEsBAh4DCgAAAAAAgBgiXAAAAAAAAAAAAAAAAAkAAAAAAAAAAAAQAOhBnAAAAHRyZWUvc3ViL1BLAQIeAwoAAAAAAIAYIlwfCOpGAgAAAAIAAAAKAAAAAAAAAAEAAACkgcMAAAB0cmVlL3N1Yi94UEsBAh4DCgAAAAAAgBgiXFNKS2gGAAAABgAAAAkAAAAAAAAAAAAAAO2h7QAAAHRyZWUvbGlua1BLBQYAAAAABgAGAFcBAAAaAQAAAAA=',
  'other.7z': 'N3q8ryccAAO7dxT49QAAAAAAAAAiAAAAAAAAAJX9X9AAM5yUqGgY/XTGkFcAyray4MwflcZfHppygFldGEDoyoAz6GAN5fRl07//419AAAAAgTMHrg/Q8bH8nz9HQVjW/gJqJajogIV7b8NMVUSSj3FRVIz2QbFsktdEEEzMZ+6NFsvqNk3KDuSOq+2kD//xacjuM3emszbBa9Fr89sGrr8cXcE/47JTEYU6NEOtPH9TkOQLA5T4HgQorAeojqwJITKaFc1BrnI+kofuwxR/y3YNXJoXkf080p/UVWsTMDpmYlS82vPjWLT14gjbl0S4t4Zx/Om8k6fZZjp4m09pJXJ1BenVleah48kcFDjzDt//2UFwABcGLwEJgMYABwsBAAEjAwEBBV0AAIAADIF6CgHCjYnqAAA=',
};
const FILES = [`640 regular file tree/${NAME}`, '755 regular file tree/run.sh', '644 regular file tree/sub/x', '777 symbolic link tree/link'];
const PATHS = [`tree/${NAME}`, 'tree/run.sh', 'tree/sub/x', 'tree/link'];
const newer = (a, b) => a.split('.').map(Number).reduce((r, n, i) => r || n - Number(b.split('.')[i] ?? 0), 0) >= 0;

export default async function archives(ctx) {
  const { assert } = ctx;
  await ctx.addUser({ name: 'cone' });
  const failed = [];
  let rows = 0;
  const row = async (name, check) => {
    rows += 1;
    try {
      await check();
    } catch (err) {
      failed.push(`  ${name} | ${String(err.message).split('\n').slice(0, 3).join(' ')}`);
    }
  };

  const deps = JSON.parse((await ctx.run(['cmake', '--version=json-v1'], { cwd: '/' })).stdout).dependencies;
  for (const [name, least] of Object.entries(AT_LEAST)) {
    await row(`${name} is ${least} or later`, () => {
      const version = deps.find((d) => d.name === name)?.version;
      assert.ok(version && newer(version, least), `it is ${version}`);
    });
  }

  for (const user of ['root', 'cone']) {
    const home = user === 'root' ? '/root' : `/home/${user}`;
    const dir = `${home}/archives`;
    const run = (argv, cwd = dir, stdin) => ctx.run(argv, { cwd, ...(stdin && { stdin }), ...(user !== 'root' && { user }) });
    const ok = async (argv, cwd, stdin) => {
      const r = await run(argv, cwd, stdin);
      assert.equal(r.status, 0, `${argv.join(' ')}: rc ${r.status} ${r.stdout}${r.stderr}`);
      return r.stdout;
    };
    const unpacked = async (cwd) => {
      assert.deepEqual((await ok(['stat', '-c', '%a %F %n', ...PATHS], cwd)).trim().split('\n'), FILES, 'types and modes');
      assert.equal(await ok(['readlink', 'tree/link'], cwd), 'run.sh\n', 'the link');
      assert.equal(await ok(['cat', `tree/${NAME}`, 'tree/sub/x'], cwd), 'grüße\nx\n', 'the contents');
      assert.equal(await ok(['tree/run.sh'], cwd), 'ran\n', 'the script runs');
      assert.equal(await ok(['bash', '-c', 'stat -c %U tree tree/* | sort -u'], cwd), `${user}\n`, 'the owner');
    };
    await ok(['bash', '-c', `umask 022; mkdir -p archives/tree/sub && cd archives/tree && echo grüße > '${NAME}' && chmod 640 '${NAME}' && printf '#!/bin/sh\\necho ran\\n' > run.sh && chmod 755 run.sh && echo x > sub/x && ln -s run.sh link`], home);

    for (const [ext, mode, ...options] of OWN) {
      await row(`${user}: ${ext}, made, listed and unpacked by cmake -E tar`, async () => {
        await ok(['cmake', '-E', 'tar', mode, `own.${ext}`, ...options, '--', 'tree']);
        const listed = (await ok(['cmake', '-E', 'tar', 'tf', `own.${ext}`])).trim().split('\n').filter((l) => !l.endsWith('/'));
        assert.deepEqual(listed.sort(), [...PATHS].sort(), 'the list');
        await ok(['mkdir', '-p', `own-${ext}`]);
        await ok(['cmake', '-E', 'tar', 'xf', `../own.${ext}`], `${dir}/own-${ext}`);
        await unpacked(`${dir}/own-${ext}`);
      });
    }

    await ok(['bash', '-c', 'cat > x.cmake'], dir, 'file(ARCHIVE_EXTRACT INPUT ${IN} DESTINATION ${OUT})\n');
    for (const [name, base64] of Object.entries(OTHERS)) {
      await row(`${user}: ${name} from another tool, unpacked by file(ARCHIVE_EXTRACT)`, async () => {
        await ok(['bash', '-c', 'base64 -d > "$0"', name], dir, base64);
        await ok(['cmake', `-DIN=${dir}/${name}`, `-DOUT=${dir}/from-${name}`, '-P', 'x.cmake']);
        await unpacked(`${dir}/from-${name}`);
      });
    }

    await ok(['bash', '-c', 'cat > c.cmake'], dir, 'file(ARCHIVE_CREATE OUTPUT ${OUT} PATHS ${IN} FORMAT paxr COMPRESSION ${C} THREADS ${N})\nfile(ARCHIVE_EXTRACT INPUT ${OUT} DESTINATION ${OUT}.d)\n');
    for (const method of ['XZ', 'Zstd']) {
      await row(`${user}: file(ARCHIVE_CREATE COMPRESSION ${method} THREADS 2)`, async () => {
        await ok(['cmake', `-DOUT=${dir}/${method}.tar`, '-DIN=tree/sub/x', `-DC=${method}`, '-DN=2', '-P', 'c.cmake']);
        assert.equal(await ok(['cat', `${method}.tar.d/tree/sub/x`]), 'x\n');
      });
    }
  }
  assert.equal(failed.length, 0, `archives: ${failed.length} of ${rows} rows failed\n${failed.join('\n')}`);
  console.log(`archives: ${rows} rows: ${deps.filter((d) => AT_LEAST[d.name]).map((d) => `${d.name} ${d.version}`).join(', ')}; ${OWN.map(([ext]) => ext).join(', ')} made, listed and unpacked, and unpacked from other tools, as root and cone`);
}
