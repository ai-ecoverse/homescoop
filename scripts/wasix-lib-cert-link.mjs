const UNDOES = /--(?:no-fatal-warnings|allow-undefined|unresolved-symbols|warn-unresolved-symbols|noinhibit-exec)\b/;

const form = (f) => /^-Wl,[^{}]+$/.test(f) || /^-l[\w.+-]+$/.test(f) || (/^\{lib\}\/[\w.+/-]+$/.test(f) && !f.split('/').includes('..'));

export function probeLdflags(probe, lib) {
  if (probe.ldflags === undefined) return [];
  const bad = (why) => new Error(`cert/meta.json probe ${probe.name}: ldflags ${why}`);
  if (!Array.isArray(probe.ldflags) || !probe.ldflags.length) throw bad('must be a non-empty array of strings');
  return probe.ldflags.map((f) => {
    if (typeof f !== 'string' || !/^\S+$/.test(f)) throw bad(`${JSON.stringify(f)} is not one argument`);
    if (UNDOES.test(f)) throw bad(`${f} would let the link pass with a warning or an unresolved symbol`);
    if (!form(f)) throw bad(`${f} is not -Wl,<options>, -l<name> or {lib}/<file>`);
    return f.replace(/^\{lib\}/, lib);
  });
}

export function probeLink(probe, { src, lib, flags, out }) {
  return ['-O2', src, ...probeLdflags(probe, lib), ...flags, '-Wl,--fatal-warnings', '-o', out];
}
