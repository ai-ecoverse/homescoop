import { satisfies } from '../cert-kernel-floor.mjs';

const S = '@ai-ecoverse/';

export async function pyDeps(ctx, { pkg }) {
  const { read, assert } = ctx;
  const manifest = async (name) => JSON.parse(await read(`/node_modules/${name}/package.json`));
  const own = await manifest(`${S}${pkg}`);
  const seen = {};
  const bad = [];
  for (const [dep, range] of Object.entries(own.dependencies || {})) {
    if (!dep.startsWith(S)) continue;
    const { version } = await manifest(dep);
    seen[dep.slice(S.length)] = version;
    if (!satisfies(version, range)) bad.push(`${own.name}@${own.version} takes ${dep} ${range}, not the installed ${version}`);
  }
  assert.ok(Object.keys(seen).length > 0, `${own.name} depends on @ai-ecoverse packages`);
  assert.ok(bad.length === 0, bad.join('; '));
  console.log(`${own.name}@${own.version} takes the installed ${Object.entries(seen).map(([n, v]) => `${n} ${v}`).join(', ')}`);
  return seen;
}
