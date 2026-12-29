const UNDOES = /--(?:no-fatal-warnings|allow-undefined|import-undefined|unresolved-symbols|warn-unresolved-symbols|allow-multiple-definition|noinhibit-exec)\b/;

const form = (f) => /^-Wl,[^{}/@]+$/.test(f) || /^-l[\w.+-]+$/.test(f) || (/^\{lib\}\/[\w.+/-]+$/.test(f) && !f.split('/').includes('..'));

export function probeLdflags(probe, lib) {
  if (probe.ldflags === undefined) return [];
  const bad = (why) => new Error(`cert/meta.json probe ${probe.name}: ldflags ${why}`);
  if (!Array.isArray(probe.ldflags) || !probe.ldflags.length) throw bad('must be a non-empty array of strings');
  return probe.ldflags.map((f) => {
    if (typeof f !== 'string' || !/^\S+$/.test(f)) throw bad(`${JSON.stringify(f)} is not one argument`);
    if (UNDOES.test(f)) throw bad(`${f} would let a bad link pass: a warning, an unresolved symbol or a duplicate`);
    if (!form(f)) throw bad(`${f} is not -Wl,<options> without a path, -l<name> or {lib}/<file>`);
    return f.replace(/^\{lib\}/, lib);
  });
}

export function probeLink(probe, { src, lib, flags, out }) {
  return ['-O2', src, ...probeLdflags(probe, lib), ...flags, '-Wl,--fatal-warnings', '-o', out];
}

export function forkPass(wasm) {
  const features = ['threads', 'bulk-memory', 'mutable-globals', 'sign-ext', 'nontrapping-float-to-int', 'exception-handling', 'simd'];
  return ['--asyncify', '-O1', '--pass-arg=asyncify-imports@wasix_32v1.proc_fork', ...features.map((f) => `--enable-${f}`), wasm, '-o', wasm];
}
