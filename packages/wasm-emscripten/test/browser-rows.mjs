import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { emHost, link, root, sh } from './em-host.mjs';
import { CALLS, DEEP, PAUSE, PREVIOUS, WAITS } from './select-programs.mjs';

const args = process.argv.slice(2);
const arg = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const spec = arg('--tarball');
const buildOnly = arg('--build-only');
if (!spec) {
  console.error('usage: browser-rows.mjs --tarball <wasm-emscripten package.tgz | npm spec> [--build-only <dir>]');
  process.exit(2);
}

const work = mkdtempSync(join(tmpdir(), 'wasm-emscripten-browser-rows-'));
const SPEC = 'select.mjs';
let code = 1;

function programs(now, before) {
  const O = '-O2';
  for (const host of [now, before]) {
    writeFileSync(join(host.run, 'waits.c'), WAITS);
    writeFileSync(join(host.run, 'deep.c'), DEEP);
    writeFileSync(join(host.run, 'pause.c'), PAUSE);
  }
  const out = [];
  const add = (host, name, argv) => {
    link(host, name, [...argv, '-o', `${name}.js`]);
    out.push({ host, name });
  };
  for (const c of CALLS) add(now, `now-${c}`, [O, `-DUSE_${c}`, 'waits.c']);
  add(now, 'now-deep', [O, 'deep.c']);
  add(now, 'now-deep-1m', [O, 'deep.c', '-sSTACK_SIZE=1048576']);
  add(now, 'now-pause', [O, 'pause.c']);
  add(before, 'before-pause', [O, 'pause.c']);
  add(before, 'before-select', [O, '-DUSE_select', 'waits.c']);
  add(before, 'before-deep', [O, 'deep.c']);
  link(before, 'waits.o', [O, '-DUSE_select', '-c', 'waits.c', '-o', 'waits.o']);
  link(before, 'deep.o', [O, '-c', 'deep.c', '-o', 'deep.o']);
  for (const o of ['waits.o', 'deep.o']) copyFileSync(join(before.run, o), join(now.run, o));
  add(now, 'mixed-select', [O, 'waits.o']);
  add(now, 'mixed-deep', [O, 'deep.o']);
  return out;
}

function pack(list, versions) {
  const pkg = join(work, 'probe/package');
  mkdirSync(join(pkg, 'bin'), { recursive: true });
  for (const { host, name } of list) {
    writeFileSync(join(pkg, 'bin', name), readFileSync(join(host.run, `${name}.js`)), { mode: 0o755 });
    writeFileSync(join(pkg, 'bin', `${name}.wasm`), readFileSync(join(host.run, `${name}.wasm`)), { mode: 0o755 });
  }
  const commands = Object.fromEntries(list.map(({ name }) => [name, { glue: `bin/${name}`, wasm: `bin/${name}.wasm` }]));
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: 'emcc-select-probe', version: '1.0.0', description: versions, slicc: { abi: 'emscripten', commands } }));
  const tgz = join(work, 'probe.tgz');
  sh('tar', ['czf', tgz, '-C', join(work, 'probe'), 'package']);
  return tgz;
}

try {
  const now = emHost(spec, join(work, 'now'));
  const before = emHost(PREVIOUS, join(work, 'before'), { tree: now.tree });
  const versions = `linked by ${now.manifest.version}, and by ${before.manifest.version}`;
  const list = programs(now, before);
  const probe = pack(list, versions);
  console.log(`== ${now.manifest.name}@${now.manifest.version}: ${list.map((p) => p.name).join(', ')} (${versions}; mixed-* are ${before.manifest.version}'s objects linked by ${now.manifest.version})`);
  if (buildOnly) {
    mkdirSync(buildOnly, { recursive: true });
    copyFileSync(probe, join(buildOnly, 'probe.tgz'));
    code = 0;
  } else {
    let modules = process.env.HOMESCOOP_CERT_NODE_MODULES;
    if (!modules) {
      const prefix = join(work, 'nm');
      const h = spawnSync('bash', ['scripts/cert-review/harness.sh', 'wasm-emscripten', prefix], { cwd: root, stdio: 'inherit' });
      if (h.status !== 0) throw new Error(`scripts/cert-review/harness.sh wasm-emscripten: rc ${h.status}`);
      modules = join(prefix, 'node_modules');
    }
    const pinned = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).devDependencies['@ai-ecoverse/slicc-kernel'];
    const failed = [];
    for (const kernel of [[], ['--kernel', `@ai-ecoverse/slicc-kernel@${pinned}`]]) {
      const r = spawnSync(process.execPath, ['scripts/browser-cert/run.mjs', '--package', 'wasm-emscripten', '--cert', 'packages/wasm-emscripten/cert/browser', '--tarball', probe, '--spec', SPEC, '--soft', ...kernel], { cwd: root, encoding: 'utf8', env: { ...process.env, HOMESCOOP_CERT_NODE_MODULES: modules }, maxBuffer: 1 << 26 });
      process.stdout.write(`${r.stdout}${r.stderr}`);
      const ran = r.status === 0 && r.stdout.includes(`browser-cert: ok packages/wasm-emscripten/cert/browser/${SPEC}`) && /^cert-run: PASS /m.test(r.stdout);
      if (!ran) failed.push(kernel[1] ?? 'the cert kernel');
    }
    if (failed.length) throw new Error(`in the browser, on ${failed.join(' and ')}: ${SPEC} failed or did not run`);
    console.log(`PASS ${now.manifest.name}@${now.manifest.version}: in Chromium, on the cert kernel and slicc-kernel ${pinned}, poll, ppoll, select, pselect and pause wait, and a stack overflow stops the program`);
    code = 0;
  }
} catch (e) {
  console.log(`FAIL ${e.stack}${e.stderr ? `\n${e.stderr.slice(-2000)}` : ''}`);
} finally {
  spawnSync('chmod', ['-R', 'u+w', work]);
  rmSync(work, { recursive: true, force: true });
}
process.exit(code);
