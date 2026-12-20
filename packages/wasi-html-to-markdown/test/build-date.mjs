import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0' };

export const isoSeconds = (seconds) => new Date(seconds * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');

export function committerDate (repo, commit) {
  const dir = mkdtempSync(join(tmpdir(), 'wasi-html-to-markdown-date-'));
  try {
    const git = (...a) => execFileSync('git', [`--git-dir=${dir}`, ...a], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    git('init', '-q', '--bare');
    git('fetch', '-q', '--depth=1', '--filter=tree:0', '--no-tags', repo, commit);
    return isoSeconds(Number(git('show', '-s', '--format=%ct', `${commit}^{commit}`)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function checkBuildDate (repo, commit, date) {
  const want = committerDate(repo, commit);
  return date === want
    ? { ok: true, line: `build-date: PASS build.date ${date} is the committer date of ${commit}` }
    : { ok: false, line: `build-date: FAIL build.date is ${date || '(empty)'}, the committer date of ${commit} is ${want}; set build.date to ${want}` };
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const [repo, commit, date] = process.argv.slice(2);
  try {
    const r = checkBuildDate(repo, commit, date);
    (r.ok ? console.log : console.error)(r.line);
    process.exit(r.ok ? 0 : 1);
  } catch (e) {
    console.error(`build-date: FAIL can't read the committer date of ${commit} from ${repo}: ${String(e?.stderr || e?.message || e).trim().split('\n').pop()}`);
    process.exit(1);
  }
}
