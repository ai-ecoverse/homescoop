import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const USER = 'cone';
export const HOME = `/home/${USER}`;

const here = dirname(fileURLToPath(import.meta.url));
export const REGISTRY = JSON.parse(readFileSync(join(here, '..', '..', 'src', 'snapshots.json'), 'utf8'));
export const DEFAULT = REGISTRY.snapshots.find((s) => s.id === 'vsnap-base-256mb');

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

export async function asUser(ctx) {
  await ctx.addUser({ name: USER });
  return (argv, options = {}) => ctx.run(argv, { cwd: HOME, user: USER, ...options, env: { HOME, ...(options.env ?? {}) } });
}

async function registryBody(url) {
  const cache = (globalThis.vpodCertSnapshots ??= {});
  if (cache[url]) return cache[url];
  let res = null;
  for (let attempt = 0; attempt < 3 && !res?.ok; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 2000));
    res = await fetch(url).catch(() => null);
  }
  if (!res?.ok) return null;
  cache[url] = new Uint8Array(await res.arrayBuffer());
  return cache[url];
}

const PASS = ({ url }) =>
  globalThis.vpodCertBody(url).then((body) =>
    body ? { status: 200, headers: [['content-type', 'application/octet-stream']], body } : { status: 502, statusText: 'registry unreachable', body: '' },
  );

const FLIP = ({ url }) =>
  globalThis.vpodCertBody(url).then((body) => {
    const copy = body.slice();
    copy[copy.length >> 1] ^= 1;
    return { status: 200, headers: [['content-type', 'application/octet-stream']], body: copy };
  });

const SHORT = ({ url }) =>
  globalThis.vpodCertBody(url).then((body) => ({ status: 200, headers: [['content-type', 'application/octet-stream']], body: body.subarray(0, body.length - 1) }));

const REFUSE = () => ({ status: 503, statusText: 'unavailable', headers: [], body: '' });

const RESPONDERS = { pass: PASS, flip: FLIP, short: SHORT, refuse: REFUSE };

export async function serveRegistry(ctx, mode = 'pass') {
  const src = `(() => { globalThis.vpodCertBody ??= ${registryBody}; return ${RESPONDERS[mode]}; })()`;
  await ctx.serve({ toString: () => src });
}

export const output = (r) => `${r.stdout}${r.stderr}`;

export async function vpodProcesses(run) {
  const r = await run(['ps', '-eo', 'pid,args']);
  if (r.status !== 0) throw new Error(`ps failed: ${output(r)}`);
  return r.stdout
    .split('\n')
    .slice(1)
    .map((l) => l.trim())
    .filter((l) => /^\d+\s+vpod(\s|$)/.test(l));
}
