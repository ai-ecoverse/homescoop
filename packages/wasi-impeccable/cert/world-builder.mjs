export default async function ({ run, write, read, assert }) {
  const H = '/home/impbuilder';
  const show = (label, r) => `${label} → rc=${r.status}\n--- stdout\n${r.stdout.slice(0, 2500)}\n--- stderr\n${r.stderr.slice(0, 800)}`;
  const put = (path, text) => write(`${H.slice(1)}/${path}`, text);
  await put('site/PRODUCT.md', '# App\n\n## Platform\nweb\n');
  await put('skill/SKILL.md', '---\nname: impeccable\nversion: 4.0.0\n---\n# Impeccable\n');
  const cache = async (min) => put('update-check.json', JSON.stringify({ lastCheck: Date.now(), latestVersion: '4.13.21', notifiedVersion: '4.13.21', notifiedAt: Date.now(), ...(min && { minVersions: { 'world-builder': min } }) }));
  const imp = (args, env = {}) => run(['impeccable', ...args], { cwd: `${H}/site`, stdin: '', env: { HOME: H, CI: '1', IMPECCABLE_NO_STALENESS_CHECK: '1', IMPECCABLE_API_URL: 'http://127.0.0.1:9/api', IMPECCABLE_SKILL_DIR: `${H}/skill`, IMPECCABLE_UPDATE_CACHE: `${H}/update-check.json`, ...env } });
  const STOP = /^UPDATE_REQUIRED_FOR_WORLD_BUILDER: /m;

  await cache('4.11.0');
  const boot = await imp(['context']);
  assert.equal(boot.status, 0, show('context below the minimum', boot));
  assert.match(boot.stdout, /^UPDATE_REQUIRED_FOR_WORLD_BUILDER: Impeccable here is v4\.0\.0 and the newest is v4\.13\.21/, show('the stop comes first', boot));
  assert.match(boot.stdout, /`npx impeccable update --yes`/, show('it names the command', boot));
  const seed = await imp(['concept-seed', '--scope', 'surface']);
  assert.equal(seed.status, 1, show('concept-seed below the minimum', seed));
  assert.match(seed.stdout, /^UPDATE_REQUIRED_FOR_WORLD_BUILDER: World Builder does not run on Impeccable v4\.0\.0; the newest is v4\.13\.21\. No roll was made\./, show('concept-seed below the minimum', seed));
  assert.equal(await read(`${H}/site/.impeccable/seed-ledger.json`), null, 'no roll is recorded');

  for (const [label, min, env] of [['no minimum', null, {}], ['the minimum is met', '4.0.0', {}], ['the update check is off', '4.11.0', { IMPECCABLE_NO_UPDATE_CHECK: '1' }]]) {
    await cache(min);
    const r = await imp(['context'], env);
    assert.equal(r.status, 0, show(label, r));
    assert.doesNotMatch(r.stdout, STOP, show(label, r));
    const roll = await imp(['concept-seed', '--scope', 'surface'], env);
    assert.doesNotMatch(roll.stdout + roll.stderr, STOP, show(`concept-seed, ${label}`, roll));
  }
  console.log('world-builder: context and concept-seed stop below the version the server asks for, and only then');
}
