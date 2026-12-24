import { published } from './published.mjs';
import { report } from './registry.mjs';

const PREVIOUS = {
  spec: '@ai-ecoverse/wasi-pnpm@12.29.0-1',
  integrity: 'sha512-80Z21Tl4MNiAmZMFqO/S5urVbdnIkZNsd2o2sRLxV1ql30Cb+jOaxW84HRlFvalldgygSVgyy0g/ZRgV6fhdWQ==',
  upstream: '12.29.0',
};

export function canReplacePnpm({ kernel }, spec) {
  const [major, minor] = kernel.version.split('.').map(Number);
  const can = major > 1 || minor >= 208;
  if (!can) console.log(`${spec}: not on slicc-kernel ${kernel.version}, which can't replace a package folder in one step; it runs on the newer kernel in extra_kernels`);
  return can;
}

export async function withPrevious(ctx, body) {
  const { run, write, read, assert, npmName } = ctx;
  const home = `/node_modules/${npmName}`;
  const next = JSON.parse(await read(`${home}/package.json`));
  const upstream = { old: PREVIOUS.upstream, new: next.homescoop.upstream };
  const root = async (line) => {
    const r = await run(['bash', '-c', line], { cwd: '/' });
    assert.equal(r.status, 0, `${line}: ${report(r)}`);
  };
  const swapIn = async (which) => {
    await root(`cp -a /pnpm-${which} /pnpm-staged && mv ${home} /pnpm-replaced && mv /pnpm-staged ${home} && rm -rf /pnpm-replaced`);
    const r = await run(['pnpm', '--version'], { cwd: '/tmp' });
    assert.deepEqual([r.status, r.stdout], [0, `${upstream[which]}\n`], `a new pnpm is the ${which} one: ${report(r)}`);
  };
  await root(`cp -a ${home} /pnpm-new && mkdir /pnpm-old`);
  for (const { path, bytes, mode } of published(PREVIOUS.spec, PREVIOUS.integrity)) {
    await write(`/pnpm-old/${path}`, bytes);
    await root(`chmod ${mode} /pnpm-old/${path}`);
  }
  try {
    await swapIn('old');
    return await body({ swapIn, root, upstream, what: `${PREVIOUS.spec} updated in place to ${next.version}` });
  } finally {
    await swapIn('new');
    await root('rm -rf /pnpm-old /pnpm-new');
  }
}
