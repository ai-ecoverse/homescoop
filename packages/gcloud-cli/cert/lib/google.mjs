import { readFileSync } from 'node:fs';
import { ok } from './gcloud.mjs';

const file = (name) => readFileSync(new URL(name, import.meta.url));

export const flat = (text) => text.replace(/\s+/g, ' ').trim();

export async function withGoogle(ctx, { server, trusted, commands }) {
  await ok(ctx, 'rm -rf /tmp/google && mkdir -p /tmp/google');
  await ctx.write('/tmp/google/google.py', file('./google.py'));
  await ctx.write('/tmp/google/server.pem', file(`../fixtures/${server}.pem`));
  for (const ca of ['ca', 'other']) await ctx.write(`/tmp/google/${ca}.pem`, file(`../fixtures/${ca}.pem`));
  await ctx.write('/tmp/google/fresh.txt', 'fresh\n');
  await ctx.write('/tmp/google/new.csv', 'three,3\n');
  const bundle = `/tmp/google/${trusted}.pem`;
  const env = { SSL_CERT_FILE: bundle, CURL_CA_BUNDLE: bundle, CLOUDSDK_CONFIG: '/tmp/google/config', CLOUDSDK_AUTH_ACCESS_TOKEN: 'cert-token', CLOUDSDK_CORE_DISABLE_PROMPTS: '1' };
  const all = { rows: {}, objects: {}, uploads: {} };
  for (let i = 0; i < commands.length; i += 2) {
    const pair = commands.slice(i, i + 2).map(([name, command, more]) => [name, command, { ...env, ...more }]);
    await ctx.write('/tmp/google/commands.json', JSON.stringify(pair));
    await ok(ctx, 'cd /tmp/google && python3 -S google.py server.pem commands.json out.json </dev/null');
    const { results, objects, uploads } = JSON.parse(await ctx.read('/tmp/google/out.json'));
    for (const r of results) all.rows[r.name] = r;
    Object.assign(all.objects, objects);
    Object.assign(all.uploads, uploads);
  }
  return all;
}
