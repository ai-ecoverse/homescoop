import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { peerTarball } from '../../../scripts/peer-tarball.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const meta = JSON.parse(readFileSync(join(here, '../cert/meta.json'), 'utf8'));
const args = process.argv.slice(2);
const arg = (n) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : undefined;
};
const spec = arg('--tarball');
const expect = arg('--expect') ?? 'current';
if (!spec || !['current', 'asi'].includes(expect)) {
  console.error('usage: kernel-emcc.mjs --tarball <wasm-emscripten package.tgz | npm spec> [--expect current|asi] [--jsh <slicc-jsh version>] [--kernel <npm spec>]');
  process.exit(2);
}
const S = '@ai-ecoverse';
const JSH = `${S}/slicc-jsh`;
const kernelSpec = arg('--kernel') ?? meta.kernel;
const jshPin = meta.needsInstall.find((n) => n.startsWith(`${JSH}@`));
assert.ok(jshPin, `cert/meta.json needsInstall pins no ${JSH}`);
const jsh = arg('--jsh') ? `${JSH}@${arg('--jsh')}` : jshPin;
const installs = [...meta.needsInstall.filter((n) => !n.startsWith(`${JSH}@`)), jsh];
const sh = (cmd, argv) => execFileSync(cmd, argv, { stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 1 << 26 }).toString();
const ASI = /TypeError: __live\.timer\.start\(\.\.\.\) is not a function/;

const work = mkdtempSync(join(tmpdir(), 'wasm-emscripten-kernel-emcc-'));
let k;
let code = 1;
try {
  const local = resolve(spec);
  const emTgz = statSync(local, { throwIfNoEntry: false }) ? local : join(work, sh('npm', ['pack', '--silent', '--pack-destination', work, spec]).trim().split('\n').pop());
  const pin = JSON.parse(execFileSync('tar', ['-xzOf', emTgz, 'package/package.json']).toString()).dependencies?.[`${S}/emscripten-cache`];
  const recipeCache = JSON.parse(readFileSync(join(here, '../../emscripten-cache/package/package.json'), 'utf8')).version;
  const peer = pin === recipeCache ? peerTarball('emscripten-cache') : null;
  const peers = peer && statSync(peer, { throwIfNoEntry: false }) ? [peer] : [];
  const nmRoot = join(work, 'nm');
  mkdirSync(nmRoot);
  sh('npm', ['install', '--prefix', nmRoot, '--no-fund', '--no-audit', '--silent', emTgz, ...peers, kernelSpec, ...installs]);
  const nm = join(nmRoot, 'node_modules');
  const ver = (n) => JSON.parse(readFileSync(join(nm, n, 'package.json'), 'utf8')).version;
  const em = `${S}/wasm-emscripten@${ver(`${S}/wasm-emscripten`)}`;
  const kver = ver(`${S}/slicc-kernel`);
  console.log(`== ${em}, ${JSH}@${ver(JSH)}, slicc-kernel ${kver} (Node entry, users enforce), wasix-python ${ver(`${S}/wasix-python`)}, wasm-clang ${ver(`${S}/wasm-clang`)}, emscripten-cache ${ver(`${S}/emscripten-cache`)}, expect ${expect}`);
  const { createNodeKernel } = await import(pathToFileURL(join(nm, `${S}/slicc-kernel/dist/node.js`)).href);
  k = await createNodeKernel({ users: 'enforce' });
  let files = 0;
  const copyTree = async (src, dest) => {
    for (const e of readdirSync(src)) {
      const p = join(src, e);
      const st = lstatSync(p);
      if (st.isDirectory()) await copyTree(p, `${dest}/${e}`);
      else if (st.isFile()) {
        await k.writeFile(`${dest}/${e}`, readFileSync(p));
        files++;
      }
    }
  };
  for (const n of readdirSync(join(nm, S)).filter((n) => n !== 'slicc-kernel')) await copyTree(join(nm, S, n), `/node_modules/${S}/${n}`);
  for (const n of ['acorn', 'acorn-import-phases']) await copyTree(join(nm, n), `/node_modules/${n}`);
  const alice = await k.users.add({ name: 'alice' });
  console.log(`== ${files} files installed; alice is uid ${alice.uid}`);
  const run = (argv) => k.run(argv, { cwd: '/home/alice', env: { HOME: '/home/alice', USER: 'alice', LOGNAME: 'alice', TMPDIR: '/tmp', PATH: '/usr/local/bin:/usr/bin:/bin' }, user: 'alice' });
  let r;
  for (let i = 0; ; i++) {
    r = await run(['node', '--version']);
    if (r.status === 0 || i >= 100) break;
    await new Promise((res) => setTimeout(res, 300));
  }
  assert.equal(r.status, 0, `node (${JSH}) is no command as alice: rc=${r.status} ${r.stderr}`);
  const asi = await run(['bash', '-c', [
    'mkdir -p asi && cd asi',
    "printf '%s\\n' 'export const timer = { start() {} };' \"export function go() { console.log('go ran'); }\" > u.mjs",
    "printf '%s\\n' \"import { timer, go } from './u.mjs';\" \"timer.start('x')\" '' 'go();' > m.mjs",
    'node m.mjs',
  ].join(' && ')]);
  const link = await run(['bash', '-c', [
    'printf \'#include <stdio.h>\\nint main(void) { puts("hello"); return 0; }\\n\' > hello.c',
    'emcc hello.c -o hello.js',
    'stat -c "%U %a %n" hello.js hello.wasm',
    'chmod +x hello.js',
    './hello.js',
  ].join(' && ')]);
  const tail = (x) => x.stderr.trim().split('\n').slice(-4).join(' | ');
  if (expect === 'current') {
    assert.equal(asi.status, 0, `the two-file ASI case (homescoop#1034) as alice: rc=${asi.status} ${tail(asi)}`);
    assert.equal(asi.stdout, 'go ran\n', `the two-file ASI case: ${asi.stdout}`);
    assert.equal(link.status, 0, `emcc hello.c -o hello.js && ./hello.js as alice (homescoop#1034): rc=${link.status} ${tail(link)}`);
    assert.equal(link.stdout, 'alice 644 hello.js\nalice 755 hello.wasm\nhello\n', `emcc hello.c -o hello.js as alice: ${link.stdout}`);
    console.log(`PASS ${em} on slicc-kernel ${kver} with ${JSH}@${ver(JSH)}: as alice (users enforce), node runs the two-file ASI case (go ran), and emcc hello.c -o hello.js links in the kernel (hello.js 644 and hello.wasm 755, alice's, as emcc writes them on a host), and ./hello.js prints hello`);
  } else {
    assert.notEqual(asi.status, 0, `the two-file ASI case runs with ${JSH}@${ver(JSH)}; this row no longer tests homescoop#1034`);
    assert.match(asi.stderr, ASI, `the ASI case fails, but not with the import rewrite's TypeError: ${tail(asi)}`);
    assert.notEqual(link.status, 0, `emcc links with ${JSH}@${ver(JSH)}; this row no longer tests homescoop#1034`);
    assert.match(link.stderr, ASI, `emcc fails, but not with the import rewrite's TypeError: ${tail(link)}`);
    assert.match(link.stderr, /tools\/compiler\.mjs/, `emcc fails outside tools/compiler.mjs: ${tail(link)}`);
    console.log(`   ASI case: ${asi.stderr.split('\n').find((l) => ASI.test(l))}`);
    console.log(`   emcc: ${link.stderr.split('\n').find((l) => /compiler\.mjs/.test(l))} … ${link.stderr.split('\n').find((l) => ASI.test(l))}`);
    console.log(`PASS negative: with ${JSH}@${ver(JSH)} on slicc-kernel ${kver} the two-file ASI case and emcc's link both stop with the import rewrite's TypeError`);
  }
  code = 0;
} catch (e) {
  console.log(`FAIL ${e.stack}`);
} finally {
  if (k) await k.terminate();
  rmSync(work, { recursive: true, force: true });
}
process.exit(code);
