import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { emHost } from './em-host.mjs';

const args = process.argv.slice(2);
const arg = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const spec = arg('--tarball');
const expect = arg('--expect') ?? 'current';
if (!spec || !['current', 'old'].includes(expect)) {
  console.error('usage: emconfigure-rows.mjs --tarball <wasm-emscripten package.tgz | npm spec> [--expect current|old]');
  process.exit(2);
}

const CONFIGURE = `#!/bin/sh
prev= build_alias= host_alias=
for a; do
  if [ -n "$prev" ]; then eval "$prev=\\$a"; prev=; continue; fi
  case $a in
    --build=*) build_alias=\${a#*=} ;;
    --host=*) host_alias=\${a#*=} ;;
    --build) prev=build_alias ;;
    --host) prev=host_alias ;;
  esac
done
: "\${ac_cv_build=\${build_alias:-guessed}}"
: "\${ac_cv_host=\${host_alias:-$ac_cv_build}}"
case $ac_cv_host in
  x86_64-*) asm=x86_64 ;;
  aarch64-*) asm=arm64 ;;
  *) asm=none ;;
esac
echo "build $ac_cv_build, host $ac_cv_host, assembler $asm"
`;
const PC = 'x86_64-pc-linux-gnu';
const WASM = 'wasm32-unknown-emscripten';
const ROWS = [
  { argv: [], want: `build ${PC}, host ${WASM}, assembler none` },
  { argv: [`--host=${WASM}`], want: `build ${PC}, host ${WASM}, assembler none` },
  { argv: [`--build=${PC}`, `--host=${WASM}`], want: `build ${PC}, host ${WASM}, assembler none` },
  { argv: ['--host=wasm64-unknown-emscripten'], want: `build ${PC}, host wasm64-unknown-emscripten, assembler none` },
  { argv: ['--build', 'aarch64-unknown-linux-gnu', '--host', WASM], want: `build aarch64-unknown-linux-gnu, host ${WASM}, assembler none` },
  { argv: [], env: { ac_cv_host: 'wasm64-unknown-emscripten' }, want: `build ${PC}, host wasm64-unknown-emscripten, assembler none`, old: `build ${PC}, host wasm64-unknown-emscripten, assembler none` },
];
const OLD = `build ${PC}, host ${PC}, assembler x86_64`;

const work = mkdtempSync(join(tmpdir(), 'wasm-emscripten-emconfigure-rows-'));
let code = 1;
try {
  const host = emHost(spec, work);
  const { manifest, run } = host;
  for (const k of ['ac_cv_build', 'ac_cv_host', 'ac_cv_target']) delete host.env[k];
  writeFileSync(join(run, 'configure'), CONFIGURE);
  chmodSync(join(run, 'configure'), 0o755);
  console.log(`== ${manifest.name}@${manifest.version}: a configure that takes its host as Autoconf does; expect ${expect}`);
  for (const { argv, env = {}, want, old = OLD } of ROWS) {
    const r = host.emcc(['./configure', ...argv], { tool: 'emconfigure.py', env });
    const what = `${Object.entries(env).map(([k, v]) => `${k}=${v} `).join('')}emconfigure ./configure ${argv.join(' ')}`.trim();
    assert.equal(r.status, 0, `${what}: ${r.stderr}`);
    assert.equal(r.stdout.trim(), expect === 'old' ? old : want, what);
    console.log(`   ok ${what}: ${r.stdout.trim()}`);
  }
  console.log(`PASS ${manifest.name}@${manifest.version}: ${expect === 'current' ? 'configure sees the Emscripten host, or the one the caller names' : 'NEGATIVE: configure sees an x86_64 Linux host, whatever --host says'}`);
  code = 0;
} catch (e) {
  console.log(`FAIL ${e.stack}`);
} finally {
  spawnSync('chmod', ['-R', 'u+w', work]);
  rmSync(work, { recursive: true, force: true });
}
process.exit(code);
