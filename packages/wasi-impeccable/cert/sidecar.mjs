import { createHash } from 'node:crypto';

export default async function ({ run, write, read, assert }) {
  const H = '/home/impsidecar';
  const show = (label, r) => `${label} → rc=${r.status}\n--- stdout\n${r.stdout.slice(0, 1500)}\n--- stderr\n${r.stderr.slice(0, 800)}`;
  const imp = (args, cwd, env = {}) => run(['impeccable', ...args], { cwd: `${H}/${cwd}`, stdin: '', env: { HOME: H, CI: '1', IMPECCABLE_OFFLINE: '1', IMPECCABLE_NO_UPDATE_CHECK: '1', ...env } });
  const put = (path, text) => write(`${H.slice(1)}/${path}`, text);
  const says = async (args, cwd, want, env) => {
    const r = await imp(args, cwd, env);
    const label = args.join(' ');
    for (const [key, value] of Object.entries(want)) {
      if (value instanceof RegExp) assert.match(String(r[key]), value, show(label, r));
      else assert.equal(r[key], value, show(label, r));
    }
    return r;
  };

  const design = (word) => `---\nname: Side\ndescription: d\n---\n\n${word}.\n`;
  const sidecar = `${H}/side/.impeccable/design.json`;
  const stale = async () => {
    const r = await says(['doctor', '--json'], 'side', { status: 0, stderr: '' });
    return JSON.parse(r.stdout).findings.some((f) => f.id === 'design-sidecar-stale');
  };
  await put('side/PRODUCT.md', '# Side\n\n## Platform\nweb\n');
  await put('side/DESIGN.md', design('Calm'));
  await says(['design-sidecar', 'stamp'], 'side', { status: 1, stdout: '', stderr: /^Cannot read \/home\/impsidecar\/side\/\.impeccable\/design\.json: No such file/ });
  await put('side/.impeccable/design.json', '{"schemaVersion":1}');
  await says(['design-sidecar', 'stamp'], 'side', { status: 1, stdout: '', stderr: 'Review and write a schemaVersion 2 sidecar with document before stamping.\n' });
  assert.equal(await read(sidecar), '{"schemaVersion":1}', 'an old sidecar is left as it was');
  await put('side/.impeccable/design.json', '{"schemaVersion":2,"name":"Side"}');
  await says(['design-sidecar', 'stamp'], 'side', { status: 0, stderr: '', stdout: 'Stamped DESIGN.md content fingerprint in .impeccable/design.json.\n' });
  assert.deepEqual(JSON.parse(await read(sidecar)), {
    schemaVersion: 2, name: 'Side',
    designMdFingerprint: { algorithm: 'sha256', normalization: 'lf-v1', digest: createHash('sha256').update(design('Calm')).digest('hex') },
  });
  assert.equal(await stale(), false, 'doctor: the stamped sidecar is current');
  await put('side/DESIGN.md', design('Loud'));
  assert.equal(await stale(), true, 'doctor: DESIGN.md changed after the stamp');

  await put('ios/PRODUCT.md', '# App\n');
  await put('ios/App.xcodeproj/project.pbxproj', 'SDKROOT = iphoneos;\n');
  await says(['context'], 'ios', { status: 0, stderr: '', stdout: /"platform":"ios"[\s\S]*PLATFORM_INFERRED: [^\n]*an Xcode project that builds for iOS/ });

  const extension = '.pi/extensions/impeccable-design-hook/index.js';
  await put('bundle/.pi/skills/impeccable/SKILL.md', '---\nname: impeccable\nversion: 9.9.9\n---\n# impeccable\n');
  await put(`bundle/${extension}`, 'export default 1;\n');
  await put('site/.git/HEAD', 'ref: refs/heads/main\n');
  await says(['install', '-y', '--providers=pi', '--scope=project'], 'site', { status: 0, stderr: '', stdout: /^Installed impeccable into: \.pi \(project\)\nInstalled hooks into: ~\/site\/\.pi\/extensions\/impeccable-design-hook$/m }, { IMPECCABLE_BUNDLE_PATH: `${H}/bundle` });
  assert.equal(await read(`${H}/site/${extension}`), 'export default 1;\n', 'the design hook for Pi is installed beside its skill');

  await says(['detect', '--element', '.hero', 'http://localhost:5173'], 'site', { status: 1, stdout: '', stderr: 'Error: this build cannot measure a rendered element (--element)\n' });
  await says(['detect', '--element=.hero', '--cdp', '9222'], 'site', { status: 1, stdout: '', stderr: 'Error: this build cannot measure a rendered element on an attached page (--element --cdp)\n' });
  console.log('sidecar: 0.1.54: design-sidecar stamp and doctor\'s stale check, the platform from an Xcode project, the design hook for Pi; detect --element refuses');
}
