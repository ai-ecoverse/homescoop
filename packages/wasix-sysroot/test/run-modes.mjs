#!/usr/bin/env node
// homescoop#169 cert for a wasix-sysroot tarball (cert/meta.json harness
// host-node): build test/modes.c against it with the pinned wasixcc, then
// run test/modes.mjs on slicc-kernel's Node entry at cert/meta.json's kernel.
//
//   node packages/wasix-sysroot/test/run-modes.mjs --tarball .homescoop-out/package.tgz [--probe r18]
//
// --probe NAME runs test/NAME.c / test/NAME.mjs instead (default: modes);
// r18 is -18's select / chdir / TZ / socketpair probe, r19 is -19's
// raise / alarm / setitimer / nanosleep probe, r20 is -20's credentials
// probe (needs slicc-kernel K1: kernel.users, run({ user })), and tzname is
// -20's strftime('%Z') probe; r21 is -21's terminal probe (slicc_tty); r22
// checks -22's slicc.libc marker in the linked program (ctx.wasm) and getitimer.
//
// --kernel-dir <dir> uses a local slicc-kernel build (its dist/node.js)
// instead of meta.kernel, e.g. to try one before it is released;
// --kernel <npm spec> a released one (an extra kernel, cert/meta.json). With
// meta "slicc_fs": true the spec requires the kernel's slicc_fs imports;
// --allow-absent checks the degraded path on a kernel without them.
//
// The sysroot is 160 MB, too big to install into a browser-cert page; the
// program under test is the small modes.wasm linked against it.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { arg, asyncify, command, here, keepSync, kernel, meta, object, sideModule, sysroot, wasixcc } from './harness.mjs';
import { ptySession } from '../../../scripts/browser-cert/context.mjs';

const args = process.argv.slice(2);
if (!arg(args, '--tarball')) {
  console.error('usage: run-modes.mjs --tarball <wasix-sysroot package.tgz> [--probe NAME] [--variant ehpic] [--host async] [--kernel-dir <dir> | --kernel <npm spec>] [--allow-absent]');
  process.exit(2);
}
const input = arg(args, '--tarball');
const tarball = input.startsWith('@') ? input : resolve(input);
const source = arg(args, '--probe') ?? 'modes';
const probe = basename(source);
// --variant ehpic builds the probe against sysroot-ehpic (legacy EH, PIC:
// what wasix-python links) instead of wasixcc's default.
const VARIANTS = {
  default: {},
  ehpic: { WASIXCC_WASM_EXCEPTIONS: 'legacy', WASIXCC_PIC: 'yes' },
  exnrefpic: { WASIXCC_PIC: 'yes' },
  eh: { WASIXCC_WASM_EXCEPTIONS: 'legacy' },
  noeh: { WASIXCC_WASM_EXCEPTIONS: 'no' },
};
const variant = arg(args, '--variant') ?? 'default';
if (!VARIANTS[variant]) throw new Error(`--variant: one of ${Object.keys(VARIANTS).join(', ')}`);
const host = arg(args, '--host') ?? 'sync';
if (!['sync', 'async'].includes(host)) throw new Error('--host: sync or async');
const kernelDir = arg(args, '--kernel-dir') && resolve(arg(args, '--kernel-dir'));
const kernelSpec = arg(args, '--kernel') ?? meta.kernel;
const work = mkdtempSync(join(tmpdir(), 'wasix-sysroot-modes-'));

try {
  console.log(`== sysroot ${tarball}`);
  const prefix = sysroot(tarball, join(work, 'sysroot'));
  console.log(`== ${probe}.wasm (pinned wasixcc, ${variant} variant)`);
  const pkg = join(work, `${probe}-pkg`);
  const spec = await import(pathToFileURL(join(here, `${source}.mjs`)).href);
  const build = spec.build ?? {};
  const env = { ...wasixcc(work), ...VARIANTS[variant], ...(build.env ?? {}) };
  const old = build.old && object(env, sysroot(build.old.sysroot, join(work, 'old-sysroot')), build.old.source, join(work, 'old.o'));
  command(env, prefix, source, pkg, probe, { args: old ? [`-D${build.old.define}`, old] : [] });
  for (const { source: file, args: flags } of build.compile ?? [])
    for (const [compiler, language] of [['wasixcc', 'c'], ['wasix++', 'c++']]) object(env, prefix, file, join(work, 'compile.o'), { compiler, args: [...flags, '-x', language] });
  const cxx = build.cxx && join(work, `${probe}-cxx-pkg`);
  if (cxx) command(env, prefix, build.cxx, cxx, `${probe}-cxx`, { ext: 'cpp', compiler: 'wasix++' });
  if (build.asyncify) {
    keepSync(pkg, probe);
    build.preAsyncified = !asyncify(env, join(pkg, `bin/${probe}.wasm`));
  }
  const side = build.side && env.WASIXCC_PIC === 'yes' ? join(work, `lib${build.side}.so`) : undefined;
  if (side) sideModule(env, prefix, build.side, side);
  const k = await kernel(work, kernelDir, { ...spec.kernelOptions, ...(host === 'async' && { blocking: 'async', emscripten: 'kernel' }) }, kernelSpec, build.packages);
  console.log(`== ${k.label} (Node entry${host === 'async' ? ', async host' : ''})`);
  await k.install(pkg);
  if (cxx) await k.install(cxx);
  if (side) await k.kernel.writeFile(`/tmp/lib${build.side}.so`, readFileSync(side));
  const ctx = { assert, requireNative: meta.slicc_fs === true && !args.includes('--allow-absent'), run: k.run, kernel: k.kernel, pty: (argv, o) => ptySession(k.kernel, argv, o), wasm: join(pkg, `bin/${probe}.wasm`), kernelVersion: k.version, variant, host, preAsyncified: build.preAsyncified === true, side: side && `/tmp/lib${build.side}.so`, sideImports: side && WebAssembly.Module.imports(new WebAssembly.Module(readFileSync(side))) };
  try {
    await spec.default(ctx);
    console.log(`PASS ${join('test', source)}.mjs`);
  } catch (e) {
    process.exitCode = 1;
    console.log(`FAIL ${join('test', source)}.mjs\n${e.stack}`);
  }
  await k.kernel.terminate();
} finally {
  rmSync(work, { recursive: true, force: true });
}
