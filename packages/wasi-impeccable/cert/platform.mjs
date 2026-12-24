const HOME = '/home/impplatform';

export default async function ({ run, write, assert }) {
  const context = async (project, files) => {
    for (const [file, text] of Object.entries(files)) await write(`${HOME}/${project}/${file}`, text);
    const r = await run(['impeccable', 'context'], { cwd: `${HOME}/${project}`, stdin: '', env: { HOME, CI: '1', IMPECCABLE_OFFLINE: '1', IMPECCABLE_NO_UPDATE_CHECK: '1' } });
    assert.equal(r.status, 0, `${project}: context: rc=${r.status}\n${r.stdout}${r.stderr}`);
    assert.equal(r.stderr, '', `${project}: context: stderr`);
    const inferred = r.stdout.split('\n').find((line) => line.startsWith('PLATFORM_INFERRED: '));
    return { platform: JSON.parse(r.stdout.match(/^RESOLVED_CONTEXT: (\{.*\})$/m)[1]).platform, inferred };
  };
  const gradle = { 'android/build.gradle.kts': 'plugins { id("com.android.application") }\n' };

  const android = await context('android', { 'PRODUCT.md': '# App\n', ...gradle });
  assert.equal(android.platform, 'android', 'context infers android from android/build.gradle.kts');
  assert.match(android.inferred ?? '', /the project carries an android\/build\.gradle\.kts, so this session treats it as `android`/);
  assert.deepEqual(await context('named', { 'PRODUCT.md': '# App\n\n## Platform\nweb\n', ...gradle }), { platform: 'web', inferred: undefined }, 'the platform that PRODUCT.md names wins');
  assert.deepEqual(await context('plain', { 'PRODUCT.md': '# App\n' }), { platform: undefined, inferred: undefined }, 'without either there is no platform');
  console.log('platform: context infers android from android/build.gradle.kts and says so; a platform named in PRODUCT.md wins');
}
