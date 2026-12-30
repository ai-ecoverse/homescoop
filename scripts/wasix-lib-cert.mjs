#!/usr/bin/env node
// Cert for a WASIX dev package (cert/meta.json harness host-node): link each
// probe in meta.probes against the package tarball in both flavours with the
// pinned wasixcc, then run cert/*.mjs on slicc-kernel's Node entry.
//
//   node scripts/wasix-lib-cert.mjs <package> --tarball <package.tgz> [--kernel-dir <dir>]
//
// meta.probes: [{ "name": "zprobe", "src": "test/zprobe.c", "pkg": ["zlib"] }]
// (optional "fork": true for a probe that forks, "flavours": { "-pic": "lib" } for a package with one flavour, and
// "cc": "bin/gfortran" for a compiler driver the package ships)
// gives the commands `zprobe` (static-main, lib/) and `zprobe-pic`
// (dynamic-main, lib-pic/). A probe is compiled with nothing but the
// package's own pkg-config Cflags/Libs (as a consumer would) and linked with
// --fatal-warnings, so an ABI mismatch (wasm-ld's "function signature
// mismatch", which links a trapping stub) fails the cert. --kernel-dir uses a
// local slicc-kernel build.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { probeContext } from './wasix-lib-cert-context.mjs';
import { forkPass, probeLdflags, probeLink } from './wasix-lib-cert-link.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const name = args[0];
if (!name || !opt('--tarball')) {
  console.error('usage: wasix-lib-cert.mjs <package> --tarball <package.tgz> [--kernel-dir <dir>]');
  process.exit(2);
}
const pkgDir = join(root, 'packages', name);
const meta = JSON.parse(readFileSync(join(pkgDir, 'cert/meta.json'), 'utf8'));
for (const p of meta.probes) probeLdflags(p, '');
const work = mkdtempSync(join(tmpdir(), `${name}-cert-`));
const sh = (cmd, argv, o = {}) => execFileSync(cmd, argv, { stdio: ['ignore', 'pipe', 'inherit'], ...o }).toString();
const FLAVOURS = {
  // static-main on the asyncify sysroot (perl, ruby)
  '': { lib: 'lib', env: { WASIXCC_PIC: 'no', WASIXCC_WASM_EXCEPTIONS: 'no', WASIXCC_MODULE_KIND: 'static-main' } },
  // dynamic-main, PIC (python)
  '-pic': { lib: 'lib-pic', env: { WASIXCC_PIC: 'yes', WASIXCC_WASM_EXCEPTIONS: 'legacy', WASIXCC_MODULE_KIND: 'dynamic-main' } },
};

try {
  console.log(`== ${name}: ${resolve(opt('--tarball'))}`);
  sh('tar', ['xzf', resolve(opt('--tarball')), '-C', work]);
  const pkg = join(work, 'package');

  const env = { ...process.env, WASIXCC_RUN_WASM_OPT: 'no' };
  // The recipe's own sysroot (toolchain.wasix_sysroot), when it pins one.
  const tc = JSON.parse(sh(process.execPath, [join(root, 'scripts/read-recipe.mjs'), name, '--json'])).toolchain ?? {};
  const sysrootEnv = tc.wasix_sysroot ? { HOMESCOOP_WASIX_SYSROOT_VERSION: tc.wasix_sysroot, HOMESCOOP_WASIX_SYSROOT_SHA: tc.wasix_sysroot_sha256 } : {};
  for (const line of sh('bash', [join(root, 'scripts/install-wasixcc.sh'), join(work, 'wasixcc')], { env: { ...process.env, ...sysrootEnv } }).split('\n')) {
    const m = line.match(/^export ([A-Z_]+)=(.*)$/);
    if (m) env[m[1]] = m[2].replace(/\$PATH/, env.PATH);
  }
  const probes = join(work, 'probes');
  mkdirSync(join(probes, 'bin'), { recursive: true });
  const commands = {};
  for (const p of meta.probes) {
    // p.flavours ({ "-pic": "lib" }) picks flavours and their lib dir, for a
    // package that ships one (wasix-openblas: PIC only, in lib/).
    const flavours = p.flavours ? Object.entries(p.flavours).map(([s, lib]) => [s, { ...FLAVOURS[s], lib }]) : Object.entries(FLAVOURS);
    for (const [suffix, f] of flavours) {
      const cmd = `${p.name}${suffix}`;
      console.log(`== link ${cmd} (${f.env.WASIXCC_MODULE_KIND}, ${f.lib}/)`);
      // Only this flavour's .pc files: no host pkg-config dirs.
      const pc = join(pkg, f.lib, 'pkgconfig');
      const flags = sh('pkg-config', ['--cflags', '--libs', '--static', ...p.pkg], {
        env: { ...process.env, PKG_CONFIG_PATH: pc, PKG_CONFIG_LIBDIR: pc, PKG_CONFIG_SYSROOT_DIR: '' },
      }).trim().split(/\s+/).filter(Boolean);
      console.log(`   pkg-config ${p.pkg.join(' ')}: ${flags.join(' ').replaceAll(pkg, '<pkg>')}`);
      if (p.ldflags) console.log(`   ldflags: ${probeLdflags(p, join(pkg, f.lib)).join(' ').replaceAll(pkg, '<pkg>')}`);
      // p.cc: a compiler driver the package ships (wasix-f2c's bin/gfortran),
      // given a copy of the source, since it may write next to it.
      let src = join(pkgDir, p.src);
      if (p.cc) {
        mkdirSync(join(work, 'src', cmd), { recursive: true });
        writeFileSync(join(work, 'src', cmd, p.src.split('/').pop()), readFileSync(src));
        src = join(work, 'src', cmd, p.src.split('/').pop());
      }
      sh(p.cc ? join(pkg, p.cc) : 'wasixcc', probeLink(p, { src, lib: join(pkg, f.lib), flags, out: join(probes, `bin/${cmd}.wasm`) }), {
        env: { ...env, ...f.env },
      });
      if (p.fork) {
        const out = join(probes, `bin/${cmd}.wasm`);
        sh(join(work, 'wasixcc/binaryen/bin/wasm-opt'), forkPass(out), { env });
      }
      commands[cmd] = { wasm: `bin/${cmd}.wasm` };
    }
  }
  writeFileSync(join(probes, 'package.json'), JSON.stringify({ name: `${name}-probes`, version: '0.0.0', slicc: { abi: 'wasi', commands } }));

  const nm = join(work, 'nm');
  mkdirSync(nm);
  const kernelDir = opt('--kernel-dir') && resolve(opt('--kernel-dir'));
  sh('npm', ['install', '--prefix', nm, '--no-fund', '--no-audit', '--silent', ...(kernelDir ? [] : [meta.kernel]), ...(meta.needsInstall || meta.needs)]);
  const kernelRoot = kernelDir ?? join(nm, 'node_modules/@ai-ecoverse/slicc-kernel');
  console.log(`== ${kernelDir ?? meta.kernel} (Node entry)`);
  const { createNodeKernel } = await import(pathToFileURL(join(kernelRoot, 'dist/node.js')).href);
  const kernel = await createNodeKernel({});
  const copyTree = async (src, dest) => {
    for (const e of readdirSync(src)) {
      const p = join(src, e);
      if (statSync(p).isDirectory()) await copyTree(p, `${dest}/${e}`);
      else await kernel.writeFile(`${dest}/${e}`, readFileSync(p));
    }
  };
  for (const need of meta.needs) await copyTree(join(nm, 'node_modules', need), `/node_modules/${need}`);
  await copyTree(probes, `/node_modules/${name}-probes`);
  const ctx = probeContext(kernel);
  for (const spec of readdirSync(join(pkgDir, 'cert')).filter((f) => f.endsWith('.mjs')).sort()) {
    try {
      await (await import(pathToFileURL(join(pkgDir, 'cert', spec)).href)).default(ctx);
      console.log(`PASS cert/${spec}`);
    } catch (e) {
      process.exitCode = 1;
      console.log(`FAIL cert/${spec}\n${e.stack}`);
    }
  }
  await kernel.terminate();
} finally {
  rmSync(work, { recursive: true, force: true });
}
