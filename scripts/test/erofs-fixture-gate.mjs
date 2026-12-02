import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildScripts } from '../list-touched-packages.mjs';

export const FIXTURE_FILES = ['scripts/install-erofs-utils.sh', 'scripts/test/unkernel-runtime-packages.test.mjs', 'scripts/test/erofs-fixture-gate.mjs', 'scripts/list-touched-packages.mjs'];

export function erofsRecipes(root) {
  return readdirSync(join(root, 'packages'), { withFileTypes: true })
    .filter((d) => d.isDirectory() && buildScripts(d.name, root).some((s) => s.path === 'scripts/erofs-layer.sh'))
    .map((d) => d.name)
    .sort();
}

export function fixtureInput(path, recipes) {
  return /^scripts\/erofs-layer[^/]*$/.test(path) || FIXTURE_FILES.includes(path) || recipes.some((r) => path.startsWith(`packages/${r}/`));
}

function git(root, env, args) {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8', timeout: 120000, env: { ...env, GIT_TERMINAL_PROMPT: '0' } });
  return r.status === 0 ? r.stdout : null;
}

function payload(env) {
  try {
    return JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  } catch {
    return null;
  }
}

export function changeRange(env, root) {
  const name = env.GITHUB_EVENT_NAME;
  if (name !== 'pull_request' && name !== 'merge_group') return null;
  const event = payload(env);
  const head = git(root, env, ['rev-parse', 'HEAD'])?.trim();
  if (!event || !head) return { unknown: `no ${name} event payload at GITHUB_EVENT_PATH, or no HEAD` };
  if (name === 'merge_group') {
    const { base_sha: base, head_sha: want } = event.merge_group ?? {};
    return base && want === head ? { base, head } : { unknown: `HEAD ${head} is not the merge group's head ${want}` };
  }
  const parents = [...(git(root, env, ['cat-file', 'commit', head]) ?? '').matchAll(/^parent (\S+)$/gm)].map((m) => m[1]);
  const want = event.pull_request?.head?.sha;
  return parents.length === 2 && parents[1] === want ? { base: parents[0], head } : { unknown: `HEAD ${head} is not the pull request's merge commit of ${want}` };
}

export function changedPaths(env, root) {
  const range = changeRange(env, root);
  if (!range || range.unknown) return range;
  if (git(root, env, ['cat-file', '-e', `${range.base}^{commit}`]) === null) git(root, env, ['fetch', '--no-tags', '--depth=1', 'origin', range.base]);
  const out = git(root, env, ['diff-tree', '-r', '-z', '--name-only', '--no-commit-id', range.base, range.head]);
  if (out === null) return { unknown: `the base ${range.base} could not be fetched or diffed` };
  return { ...range, paths: out.split('\0').filter(Boolean) };
}

export function erofsFixtureGate(env, root) {
  const changed = changedPaths(env, root);
  if (!changed) return { run: true, why: 'erofs-layer fixture: runs, not a pull request or merge group run' };
  if (changed.unknown) return { run: true, why: `erofs-layer fixture: runs, the change is unknown (${changed.unknown})` };
  const recipes = erofsRecipes(root);
  const hits = changed.paths.filter((p) => fixtureInput(p, recipes));
  const range = `${changed.base.slice(0, 12)}..${changed.head.slice(0, 12)}`;
  if (hits.length) {
    const more = hits.length > 5 ? ` and ${hits.length - 5} more` : '';
    return { run: true, why: `erofs-layer fixture: runs, ${range} touches ${hits.slice(0, 5).join(', ')}${more}` };
  }
  const inputs = ['scripts/erofs-layer*', ...FIXTURE_FILES, ...recipes.map((r) => `packages/${r}/`)];
  return { run: false, why: `erofs-layer fixture: skipped, ${range} touches none of its inputs (${inputs.join(', ')}), so it downloads nothing (#2308)` };
}
