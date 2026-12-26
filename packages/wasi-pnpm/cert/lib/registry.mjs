import { createHash } from 'node:crypto';
import { tarball } from '../../test/fixtures/registry.mjs';

export const REGISTRY = 'http://registry.test/';

export const LONG_AGO = '2026-01-01T00:00:00.000Z';

export function packageSet() {
  const packages = {};
  const add = (name, version, manifest = {}, files = {}, { published = LONG_AGO } = {}) => {
    const full = { name, version, ...manifest };
    const { deprecated, ...packed } = full;
    const tgz = tarball({ 'package.json': JSON.stringify(packed), ...files });
    packages[name] ??= {};
    packages[name][version] = {
      manifest: full,
      published,
      tgz: tgz.toString('base64'),
      integrity: `sha512-${createHash('sha512').update(tgz).digest('base64')}`,
    };
  };
  return { packages, add, integrity: (name, version) => packages[name][version].integrity };
}

export function packument(name, versions, base) {
  const all = Object.entries(versions);
  return {
    name,
    'dist-tags': { latest: all.at(-1)[0] },
    time: Object.fromEntries(all.filter(([, { published }]) => published).map(([version, { published }]) => [version, published])),
    versions: Object.fromEntries(all.map(([version, { manifest, integrity }]) => [
      version,
      { ...manifest, dist: { tarball: `${base}${name}/-/${name.split('/').pop()}-${version}.tgz`, integrity } },
    ])),
  };
}

export function responder(packages, registry = REGISTRY) {
  const served = {
    documents: Object.fromEntries(Object.entries(packages).map(([name, versions]) => [name, packument(name, versions, registry)])),
    tarballs: Object.fromEntries(Object.entries(packages).flatMap(([name, versions]) => Object.entries(versions).map(([version, { tgz }]) => [`${name}/-/${name.split('/').pop()}-${version}.tgz`, tgz]))),
  };
  return {
    toString: () => `(() => {
      const { documents, tarballs } = ${JSON.stringify(served)};
      window.certRequests = [];
      return async (req) => {
        const url = new URL(req.url);
        const path = decodeURIComponent(url.pathname.slice(1));
        window.certRequests.push(url.host === ${JSON.stringify(new URL(registry).host)} ? path : req.url);
        if (url.host !== ${JSON.stringify(new URL(registry).host)}) return { status: 502, body: 'unreachable' };
        if (tarballs[path]) {
          await window.certHold;
          return { headers: [['content-type', 'application/octet-stream']], body: Uint8Array.from(atob(tarballs[path]), (c) => c.charCodeAt(0)) };
        }
        const json = [['content-type', 'application/json']];
        const [, name, wanted] = /^((?:@[^/]+\\/)?[^/]+)(?:\\/([^/]+))?$/.exec(path) ?? [];
        const document = documents[name];
        const body = wanted === undefined ? document : document?.versions[document['dist-tags'][wanted] ?? wanted];
        return body ? { headers: json, body: JSON.stringify(body) } : { status: 404, headers: json, body: '{"error":"not found"}' };
      };
    })()`,
  };
}

export const requests = (ctx) => ctx.page.evaluate(() => window.certRequests);

export const forgetRequests = (ctx) => ctx.page.evaluate(() => {
  window.certRequests.length = 0;
});

export const holdTarballs = (ctx) => ctx.page.evaluate(() => {
  window.certHold = new Promise((resolve) => {
    window.certRelease = resolve;
  });
});

export const releaseTarballs = (ctx) => ctx.page.evaluate(() => {
  window.certRelease?.();
  window.certHold = undefined;
});

export const report = (r) => `rc=${r.status}\n--- stdout\n${r.stdout.slice(-1500)}\n--- stderr\n${r.stderr.slice(-2500)}`;

const PNPM_FOLDERS = ['/root/.cache/pnpm', '/home/bob/.cache/pnpm', ...['/usr/local/share/pnpm', '/home/bob/.local/share/pnpm'].flatMap((home) => [`${home}/store`, `${home}/global`])];

export async function leaveNothing(ctx, ...folders) {
  const r = await ctx.run(['rm', '-rf', ...PNPM_FOLDERS, ...folders], { cwd: '/' });
  ctx.assert.equal(r.status, 0, `rm -rf: ${report(r)}`);
}
