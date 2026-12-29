import { spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync } from 'node:fs';

const [tarball, , ...kernels] = process.argv.slice(2);
const cert = 'packages/wasix-openssh/cert';
const started = Date.now();
copyFileSync('scripts/many-steps-spec.mjs', `${cert}/many-steps.mjs`);
const runs = kernels.map((kernel) => ({ kernel, got: [] }));
let failed = false;
const rounds = Number(process.env.ROUNDS ?? 2);
for (let round = 0; round < rounds; round++) {
  for (const run of round % 2 ? runs.toReversed() : runs) {
    const r = spawnSync('bash', [`${cert}/ci.sh`, '--tarball', tarball, '--kernel', `@ai-ecoverse/slicc-kernel@${/^\d/.test(run.kernel) ? run.kernel : `file:${process.cwd()}/kernels/${run.kernel}.tgz`}`, '--only', 'many-steps.mjs'], { encoding: 'utf8', maxBuffer: 1 << 28, timeout: 15 * 60 * 1000 });
    const got = r.status === 0 && /steps (\{.*\}) end/.exec(r.stdout)?.[1];
    if (!got) {
      failed = true;
      console.log(`failed: ${run.kernel} ${r.status} ${r.signal} ${r.stdout.slice(-1500)} ${r.stderr.slice(-1500)}`);
      continue;
    }
    run.got.push(JSON.parse(got));
    for (const line of r.stdout.split('\n').filter((l) => l.startsWith('PROFILE'))) console.log(`${run.kernel} ${line}`);
    console.log(`measured ${run.kernel}: ${got} (${Math.round((Date.now() - started) / 1000)} s into the job)`);
  }
}
const heads = ['wall', 'kernel', 'all', 'idle'];
const cell = (run, what) => run.got.map((g) => g[what]).join(', ');
const table = [
  `| slicc-kernel | ${heads.join(' | ')} |`,
  `| --- |${' --- |'.repeat(heads.length)}`,
  ...runs.map((run) => `| ${run.kernel} | ${heads.map((h) => cell(run, h)).join(' | ')} |`),
].join('\n');
console.log(`\nTABLE (s)\n${table}`);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${table}\n`);
if (failed) process.exitCode = 1;
