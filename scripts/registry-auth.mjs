#!/usr/bin/env node
/**
 * curl arguments for a source served by an OCI registry that wants a token
 * even for public images (ghcr.io): a blob or manifest URL
 * https://ghcr.io/v2/<owner>/<image>/{blobs,manifests}/sha256:<digest>
 * gets an anonymous pull token and, for a manifest, the OCI Accept header.
 * Any other URL gets nothing. homescoop_fetch and refresh-recipe-sha.mjs
 * add these to their curl; the sha256 pin is still the check.
 *
 *   node scripts/registry-auth.mjs <url>    prints one curl argument per line
 */
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const OCI = /^https:\/\/ghcr\.io\/v2\/([a-z0-9._-]+\/[a-z0-9._/-]+)\/(blobs|manifests)\/sha256:[0-9a-f]{64}$/;
const ACCEPT = 'application/vnd.oci.image.manifest.v1+json, application/vnd.oci.image.index.v1+json';

export function registryOf(url) {
  const m = OCI.exec(String(url));
  return m ? { repository: m[1], kind: m[2] } : null;
}

export function curlArgs(url, token = (repository) => anonymousToken(repository)) {
  const r = registryOf(url);
  if (!r) return [];
  const args = ['-H', `Authorization: Bearer ${token(r.repository)}`];
  if (r.kind === 'manifests') args.push('-H', `Accept: ${ACCEPT}`);
  return args;
}

export function anonymousToken(repository) {
  const body = execFileSync('curl', ['-fsSL', '--retry', '5', '--retry-all-errors', '--retry-delay', '2', `https://ghcr.io/token?scope=repository:${repository}:pull`], { encoding: 'utf8' });
  const token = JSON.parse(body).token;
  if (!token) throw new Error(`registry-auth: ghcr.io gave no token for ${repository}`);
  return token;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const url = process.argv[2];
  if (!url) {
    console.error('usage: registry-auth.mjs <url>');
    process.exit(2);
  }
  for (const a of curlArgs(url)) console.log(a);
}
