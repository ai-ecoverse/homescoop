import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { job, text } from './ladder-workflow.mjs';

const KINDS = { TEST: 'test-secrets', DEPLOY: 'deploy-secrets', RELEASE: 'release-secrets' };
const DECLARED = new Set([
  'AWS_BEARER_TOKEN_BEDROCK',
  'SLICC_ISSUES_TOKEN',
  'CLOUDFLARE_API_TOKEN',
  ...Object.keys(KINDS).flatMap((kind) => Array.from({ length: 8 }, (_, i) => `PIPELINE_${kind}_SECRET_${i + 1}`)),
]);
const PERMISSIONS = {
  contents: 'write',
  actions: 'read',
  issues: 'write',
  'pull-requests': 'write',
  statuses: 'write',
  'id-token': 'write',
  attestations: 'write',
};
const rootPackage = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));

function block(body, key) {
  const lines = body.split('\n');
  const at = lines.findIndex((line) => line === `    ${key}:`);
  if (at < 0) return null;
  const out = {};
  for (const line of lines.slice(at + 1)) {
    const m = /^ {6}([A-Za-z0-9_-]+): (.+)$/.exec(line);
    if (!m) break;
    out[m[1]] = m[2];
  }
  return out;
}

function version(value) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(value);
  assert.ok(m, `${value} is not an exact X.Y.Z`);
  return m.slice(1).map(Number);
}

function atLeast(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
}

export function pipelineCall(yml = text, pkg = rootPackage) {
  const body = job('pipeline', yml);
  const pin = /^ {4}uses: ai-ecoverse\/slicc-shared-web\/\.github\/workflows\/pipeline\.yml@v(\S+)$/m.exec(body);
  assert.ok(pin, 'the pipeline job calls pipeline.yml at a vX.Y.Z tag');
  const ref = version(pin[1]);
  assert.ok(ref[0] >= 3, `pipeline.yml@v${pin[1]} is before v3: its deploy and release secrets come from secrets: inherit`);
  assert.ok(atLeast(ref, [3, 0, 1]), `pipeline.yml@v${pin[1]}: v2.19.0 to v3.0.0 skip both reviewers on a private-fix label`);
  if (/^ {4}types: \[[^\]]*\bready_for_review\b[^\]]*\]$/m.test(yml)) {
    assert.ok(atLeast(ref, [3, 4, 0]), `pipeline.yml@v${pin[1]} reviews drafts: only v3.4.0 and later hold a draft back until ready_for_review (#2349)`);
  }
  const tooling = pkg.devDependencies?.['@ai-ecoverse/slicc-shared-web'];
  assert.ok(tooling, 'the root package.json has no @ai-ecoverse/slicc-shared-web devDependency, whose harness/shard.cjs the test shards load');
  const npm = version(tooling);
  assert.equal(npm[0], ref[0], `@ai-ecoverse/slicc-shared-web ${tooling} is not on pipeline.yml@v${pin[1]}'s major`);
  assert.ok(atLeast(npm, ref), `@ai-ecoverse/slicc-shared-web ${tooling} is older than pipeline.yml@v${pin[1]}, which needs its harness at its version or later`);
  assert.doesNotMatch(body, /^ {4}secrets: inherit\s*$/m, 'the pipeline gets secrets: inherit, every secret of the repo');
  const secrets = block(body, 'secrets');
  assert.ok(secrets && Object.keys(secrets).length > 0, 'the pipeline job has no explicit secrets: map');
  const inputs = block(body, 'with') ?? {};
  for (const [name, value] of Object.entries(secrets)) {
    assert.ok(DECLARED.has(name), `${name} is not a secret pipeline.yml declares`);
    assert.match(value, /^\$\{\{ secrets\.[A-Za-z_][A-Za-z0-9_]* \}\}$/, `${name} maps to one repo or org secret`);
    const slot = /^PIPELINE_([A-Z]+)_SECRET_(\d)$/.exec(name);
    if (!slot) continue;
    const listed = (inputs[KINDS[slot[1]]] ?? '').trim().split(/\s+/).filter(Boolean);
    assert.ok(listed.length >= Number(slot[2]), `${name} has a value but ${KINDS[slot[1]]} names no entry ${slot[2]}`);
  }
  assert.equal(secrets.AWS_BEARER_TOKEN_BEDROCK, '${{ secrets.AWS_BEARER_TOKEN_BEDROCK }}', 'the reviewers get the org Bedrock token');
  assert.doesNotMatch(body, /RENOVATE_REFRESH_APP_KEY/, 'the renovate-refresh App key reaches the pipeline');
  assert.deepEqual(block(body, 'permissions'), PERMISSIONS, "the pipeline job's permissions are what its jobs request");
  return { ref: pin[1], tooling, secrets: Object.keys(secrets) };
}

test('the pipeline is slicc-shared-web v3.0.1 or later (v3.4.0 or later with ready_for_review), with its tooling package on the same major, an explicit secrets map and the permissions its jobs request', () => {
  assert.match(text, /^ {4}types: \[[^\]]*\bready_for_review\b/m, 'ladder-build.yml lists ready_for_review (#2349)');
  const call = pipelineCall();
  assert.deepEqual(call.secrets, ['AWS_BEARER_TOKEN_BEDROCK']);
});

test('NEGATIVE: main before this change (pipeline.yml@v2.18.0, secrets: inherit, @ai-ecoverse/slicc-shared-web 2.20.0) fails the spec', () => {
  const old = text
    .replace(/pipeline\.yml@v\d+\.\d+\.\d+$/m, 'pipeline.yml@v2.18.0')
    .replace(/^ {4}secrets:\n( {6}.+\n)+/m, '    secrets: inherit\n');
  const oldPackage = { devDependencies: { ...rootPackage.devDependencies, '@ai-ecoverse/slicc-shared-web': '2.20.0' } };
  assert.throws(() => pipelineCall(old, oldPackage), /is before v3/);
  assert.throws(() => pipelineCall(old), /is before v3/);
  const ref = (v) => text.replace(/pipeline\.yml@v\d+\.\d+\.\d+$/m, `pipeline.yml@v${v}`);
  assert.throws(() => pipelineCall(ref('2.19.0')), /is before v3/);
  assert.throws(() => pipelineCall(ref('3.0.0')), /skip both reviewers on a private-fix label/);
  assert.throws(() => pipelineCall(ref('3.3.2')), /reviews drafts: only v3\.4\.0 and later/);
  assert.doesNotThrow(() => pipelineCall(ref('3.3.2').replace(/, ready_for_review\]/, ']')));
  assert.throws(() => pipelineCall(text, oldPackage), /not on pipeline\.yml@v3\.\d+\.\d+'s major/);
  const behind = { devDependencies: { ...rootPackage.devDependencies, '@ai-ecoverse/slicc-shared-web': '3.0.1' } };
  assert.throws(() => pipelineCall(text, behind), /is older than pipeline\.yml/);
  const inherit = text.replace(/^ {4}secrets:\n( {6}.+\n)+/m, '    secrets: inherit\n');
  assert.throws(() => pipelineCall(inherit), /secrets: inherit/);
  const extra = text.replace(/^( {4}secrets:\n)/m, '$1      RENOVATE_REFRESH_APP_KEY: ${{ secrets.RENOVATE_REFRESH_APP_KEY }}\n');
  assert.throws(() => pipelineCall(extra), /RENOVATE_REFRESH_APP_KEY is not a secret pipeline\.yml declares/);
  const slot = text.replace(/^( {4}secrets:\n)/m, '$1      PIPELINE_TEST_SECRET_1: ${{ secrets.RENOVATE_REFRESH_APP_KEY }}\n');
  assert.throws(() => pipelineCall(slot), /PIPELINE_TEST_SECRET_1 has a value but test-secrets names no entry 1/);
  const narrow = text.replace(/^ {6}statuses: write\n/m, '');
  assert.throws(() => pipelineCall(narrow), /permissions are what its jobs request/);
});
