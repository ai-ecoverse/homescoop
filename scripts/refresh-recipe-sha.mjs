#!/usr/bin/env node
/**
 * Download recipe source URL(s) and rewrite sha256 in recipe.yaml.
 *
 *   node scripts/refresh-recipe-sha.mjs zlib
 *   node scripts/refresh-recipe-sha.mjs bash
 *   node scripts/refresh-recipe-sha.mjs --all
 *   node scripts/refresh-recipe-sha.mjs zlib --check
 *   node scripts/refresh-recipe-sha.mjs py-numpy --verify-repack
 *   node scripts/refresh-recipe-sha.mjs llvm-emscripten --reroll [--base origin/main]
 *
 * A source with `tag:` (e.g. `v{{version}}`) that pins a commit is re-pinned
 * to the commit the tag names first, when the version moved (repinTag).
 *
 * A pin is rewritten only when its resolved URL differs from the one at the
 * merge-base with --base (default origin/main, or RECIPE_SHA_BASE). New bytes
 * for an unchanged URL fail (#1267), unless the source pins `tree:`, the
 * archive's tree matches it, and --reroll asks for the re-roll explicitly.
 * --verify-tree also checks a pinned tree when the sha256 matches.
 *
 * When a url's download fails, its source.mirrors (sources.<key>.mirrors)
 * are tried in order, and a mirror's bytes count only when they match the pin.
 * A mirror never sets or refreshes a pin: it is tried only when the url and
 * the pin are both the base's (see fetchFromMirrors).
 *
 * Repack recipes (repack.from) never fetch their source, so a wrong sha256
 * would never fail a build (#730). Builds skip them (their bytes come from
 * npm, not the source); with --verify-repack (the PR run's recipe-sha job)
 * they are verified, never rewritten, and a mismatch fails.
 *
 * scripts/recipe-sha-allowlist.txt lists the known mismatches, one
 * `<package> #<issue> <reason>` per line. An entry can't outlive its fix:
 * with --verify-repack it fails once the pins match, once the issue is
 * closed, or once scripts/cert-review/repack-input.mjs finds the package's
 * repack chain attested. RECIPE_SHA_FIXTURES=<json> ({ issues: { N: "OPEN" },
 * attested: { pkg: false } }) stands in for GitHub and npm in tests.
 */
import { readFileSync, writeFileSync, existsSync, readdirSync, mkdtempSync, mkdirSync, copyFileSync, rmSync } from 'node:fs';
import { bodyKind, buildPins, checkArchiveTree, describe as describeTree, expandUrl, githubArchive, isSourceBody, sourceJobs } from './source-tree.mjs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const all = args.includes('--all');
const checkOnly = args.includes('--check');
const verifyRepack = args.includes('--verify-repack');
const verifyTree = args.includes('--verify-tree');
const ciReroll = args.includes('--ci-reroll');
const keepPin = args.includes('--keep-pin');
const reroll = args.includes('--reroll') || ciReroll;
const baseIdx = args.indexOf('--base');
const baseRef = baseIdx >= 0 ? args[baseIdx + 1] : process.env.RECIPE_SHA_BASE || 'origin/main';
const names = all
  ? readdirSync(join(root, 'packages')).filter((d) =>
      existsSync(join(root, 'packages', d, 'recipe.yaml'))
    )
  : args.filter((a, i) => !a.startsWith('-') && !(baseIdx >= 0 && i === baseIdx + 1));

if (!names.length) {
  console.error('usage: refresh-recipe-sha.mjs <package>|--all');
  process.exit(2);
}

function recipeJson(name) {
  const r = spawnSync(
    process.execPath,
    [join(root, 'scripts/read-recipe.mjs'), name, '--json'],
    { encoding: 'utf8', cwd: root }
  );
  if (r.status !== 0) throw new Error(r.stderr || `read-recipe ${name}`);
  return JSON.parse(r.stdout);
}

function sha256File(path) {
  const h = createHash('sha256');
  h.update(readFileSync(path));
  return h.digest('hex');
}

// curl --retry count; scripts/test/source-mirrors.test.mjs sets 0 so a 403 fails fast.
const CURL_RETRY = /^\d+$/.test(process.env.HOMESCOOP_FETCH_RETRY || '') ? process.env.HOMESCOOP_FETCH_RETRY : '5';

/** A ghcr.io blob or manifest url's token and Accept header (scripts/registry-auth.mjs), else nothing. */
function registryAuth(url) {
  if (!/^https:\/\/ghcr\.io\/v2\//.test(url)) return [];
  const r = spawnSync(process.execPath, [join(root, 'scripts/registry-auth.mjs'), url], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`registry-auth ${url}: ${r.stderr}`);
  return r.stdout.split('\n').filter(Boolean);
}

/** Download url into a temp dir; the caller removes `dir`. */
function fetchBlob(url, pin) {
  const dir = mkdtempSync(join(tmpdir(), 'homescoop-sha-'));
  const file = join(dir, `blob${(url.match(/\.(tar\.[a-z0-9]+|tgz|txz|tbz2|zip)$/i) || [''])[0]}`);
  let type;
  try {
    type = execFileSync(
      'curl',
      ['-fsSL', '--connect-timeout', '20', '--retry', CURL_RETRY, '--retry-all-errors', '--retry-delay', '2', ...registryAuth(url), '-w', '%{content_type}', '-o', file, url],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }
    );
  } catch (e) {
    rmSync(dir, { recursive: true, force: true });
    throw e;
  }
  const body = bodyKind(file);
  const shownType = type.replace(/[^\x20-\x7e]/g, '?').slice(0, 80);
  const digest = sha256File(file);
  return {
    dir,
    file,
    digest,
    usable: digest === pin || isSourceBody(url, body),
    details: `${body.size} bytes, ${shownType ? `content type ${shownType}` : 'no content type'}, ${body.what}`,
  };
}

function fetchSource(url, pin) {
  const blob = fetchBlob(url, pin);
  if (blob.usable) return blob;
  rmSync(blob.dir, { recursive: true, force: true });
  console.log(`   not the source: ${blob.details}; trying ${url} again`);
  if (CURL_RETRY !== '0') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000);
  return fetchBlob(url, pin);
}

/**
 * The base commit: the merge-base of HEAD with the base ref. With `tip`, a
 * shallow checkout (the PR run's build jobs) that has no merge-base
 * fetches the base branch's tip (depth 1) and uses that instead (the mirror
 * check and the sha refresh), and a branch behind a base that changed the
 * source then fails closed until it merges the base.
 */
let baseCommit;
let baseTip;
function resolveBase({ tip = false } = {}) {
  if (baseCommit !== undefined) return baseCommit;
  const mb = spawnSync('git', ['merge-base', 'HEAD', baseRef], { encoding: 'utf8', cwd: root });
  if (mb.status === 0) return (baseCommit = mb.stdout.trim());
  const why = `git merge-base HEAD ${baseRef}: ${(mb.stderr || '').trim() || 'failed'}`;
  if (tip) {
    if (baseTip !== undefined) return baseTip;
    const shallow = spawnSync('git', ['rev-parse', '--is-shallow-repository'], { encoding: 'utf8', cwd: root }).stdout.trim() === 'true';
    const branch = baseRef.replace(/^origin\//, '');
    if (shallow && branch) {
      const f = spawnSync('git', ['fetch', '--quiet', '--no-tags', '--depth=1', 'origin', `refs/heads/${branch}`], { encoding: 'utf8', cwd: root });
      const head = f.status === 0 && spawnSync('git', ['rev-parse', 'FETCH_HEAD'], { encoding: 'utf8', cwd: root });
      if (head && head.status === 0) {
        baseTip = head.stdout.trim();
        console.log(`   base: shallow checkout, comparing against the tip of ${branch} (${baseTip})`);
        return baseTip;
      }
    }
  }
  throw new Error(
    `can't resolve the base ${baseRef} (${why}), ` +
      'so it can\'t tell whether a source URL changed. Fetch it or pass --base <ref>.'
  );
}

/** The recipe at the base (see resolveBase), or null when the package is new there. */
function baseRecipe(name, opts) {
  const commit = resolveBase(opts);
  const show = spawnSync('git', ['show', `${commit}:packages/${name}/recipe.yaml`], { encoding: 'utf8', cwd: root });
  if (show.status !== 0) return null;
  const dir = mkdtempSync(join(tmpdir(), 'homescoop-base-'));
  try {
    mkdirSync(join(dir, 'scripts'));
    mkdirSync(join(dir, 'packages', name), { recursive: true });
    copyFileSync(join(root, 'scripts/read-recipe.mjs'), join(dir, 'scripts/read-recipe.mjs'));
    writeFileSync(join(dir, 'packages', name, 'recipe.yaml'), show.stdout);
    const r = spawnSync(process.execPath, [join(dir, 'scripts/read-recipe.mjs'), name, '--json'], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`read-recipe ${name} at ${baseRef}: ${r.stderr}`);
    return JSON.parse(r.stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const GO_DL = 'https://go.dev/dl/';
const GO_ARCHIVES = { go_sha256_linux_x64: 'linux-amd64', go_sha256_macos_arm64: 'darwin-arm64' };

function goRelease(version) {
  const blob = fetchBlob(`${GO_DL}?mode=json&include=all`, '');
  try {
    const release = JSON.parse(readFileSync(blob.file, 'utf8')).find((r) => r.version === `go${version}`);
    if (!release) throw new Error(`${GO_DL} lists no go${version}`);
    return release;
  } finally {
    rmSync(blob.dir, { recursive: true, force: true });
  }
}

function refreshGo(name, recipe, text) {
  const { toolchain } = recipe;
  const keys = Object.keys(GO_ARCHIVES).filter((key) => toolchain?.[key]);
  if (!toolchain?.go || !keys.length) return text;
  const base = baseRecipe(name, { tip: true })?.toolchain;
  if (!base?.go || String(base.go) === String(toolchain.go)) return text;
  console.log(`== ${name} toolchain.go: ${base.go} → ${toolchain.go}`);
  const release = goRelease(toolchain.go);
  for (const key of keys) {
    const file = `go${toolchain.go}.${GO_ARCHIVES[key]}.tar.gz`;
    const listed = release.files.find((f) => f.filename === file)?.sha256;
    if (!/^[0-9a-f]{64}$/.test(listed ?? '')) throw new Error(`${name}: ${GO_DL} lists no sha256 for ${file}. Nothing was written.`);
    const pin = String(toolchain[key]);
    if (pin === listed) continue;
    if (pin !== String(base[key])) throw new Error(`${name}: toolchain.${key} is ${pin}, which this branch set, but ${GO_DL} lists ${listed} for ${file}. Nothing was written.`);
    const blob = fetchSource(`${GO_DL}${file}`, '');
    rmSync(blob.dir, { recursive: true, force: true });
    if (blob.digest !== listed) throw new Error(`${name}: ${GO_DL}${file} hashes to ${blob.digest}, but ${GO_DL} lists ${listed}. Nothing was written.`);
    const line = `  ${key}: "${pin}"`;
    if (text.split(line).length !== 2) throw new Error(`${name}: toolchain.${key} isn't on one line of its own in recipe.yaml. Nothing was written.`);
    text = text.replace(line, `  ${key}: "${listed}"`);
    console.log(`   ${key}: ${pin} → ${listed}`);
  }
  return text;
}

const ZIG_DL = 'https://ziglang.org/download/';
const ZIG_ARCHIVES = { zig_sha256_linux_x64: 'x86_64-linux', zig_sha256_macos_arm64: 'aarch64-macos' };

function zigRelease(version) {
  const blob = fetchBlob(`${ZIG_DL}index.json`, '');
  try {
    const release = JSON.parse(readFileSync(blob.file, 'utf8'))[version];
    if (!release) throw new Error(`${ZIG_DL}index.json lists no ${version}`);
    return release;
  } finally {
    rmSync(blob.dir, { recursive: true, force: true });
  }
}

function refreshZig(name, recipe, text) {
  const { toolchain } = recipe;
  const keys = Object.keys(ZIG_ARCHIVES).filter((key) => toolchain?.[key]);
  if (!keys.length || toolchain.zig) return text;
  const base = baseRecipe(name, { tip: true });
  const [was, now] = [String(base?.version ?? ''), String(recipe.version)];
  if (!base?.toolchain || was === now) return text;
  console.log(`== ${name} toolchain.zig_sha256: ${was} → ${now}`);
  const release = zigRelease(now);
  for (const key of keys) {
    const url = `${ZIG_DL}${now}/zig-${ZIG_ARCHIVES[key]}-${now}.tar.xz`;
    const entry = release[ZIG_ARCHIVES[key]];
    const listed = entry?.tarball === url ? entry.shasum : '';
    if (!/^[0-9a-f]{64}$/.test(listed)) throw new Error(`${name}: ${ZIG_DL}index.json lists no sha256 for ${url}. Nothing was written.`);
    const pin = String(toolchain[key]);
    if (pin === listed) continue;
    if (pin !== String(base.toolchain[key])) throw new Error(`${name}: toolchain.${key} is ${pin}, which this branch set, but ${ZIG_DL}index.json lists ${listed} for ${url}. Nothing was written.`);
    const blob = fetchSource(url, '');
    rmSync(blob.dir, { recursive: true, force: true });
    if (blob.digest !== listed) throw new Error(`${name}: ${url} hashes to ${blob.digest}, but ${ZIG_DL}index.json lists ${listed}. Nothing was written.`);
    const line = `  ${key}: "${pin}"`;
    if (text.split(line).length !== 2) throw new Error(`${name}: toolchain.${key} isn't on one line of its own in recipe.yaml. Nothing was written.`);
    text = text.replace(line, `  ${key}: "${listed}"`);
    console.log(`   ${key}: ${pin} → ${listed}`);
  }
  return text;
}

function refreshBuild(name, check) {
  const path = join(root, 'packages', name, 'build.sh');
  if (!existsSync(path)) return null;
  let text = readFileSync(path, 'utf8');
  const pins = buildPins(text);
  if (!pins.length) return null;
  const show = spawnSync('git', ['show', `${resolveBase({ tip: true })}:packages/${name}/build.sh`], { encoding: 'utf8', cwd: root });
  if (show.status !== 0) return null;
  const base = buildPins(show.stdout);
  const before = text;
  for (const { url, sha } of pins) {
    const was = base.find((b) => b.sha === sha);
    if (!was || base.some((b) => b.url === url)) continue;
    console.log(`== ${name} build.sh: ${was.url} → ${url}`);
    if (check) throw new Error(`${name}: build.sh fetches ${url} with the sha256 of ${was.url}. Run refresh-recipe-sha.mjs ${name}.`);
    if (text.split(sha).length !== 2) throw new Error(`${name}: build.sh names ${sha} more than once. Nothing was written.`);
    const blob = fetchSource(url, '');
    rmSync(blob.dir, { recursive: true, force: true });
    if (!blob.usable) throw new Error(`${url} is not the source: ${blob.details}. Its sha256 (${blob.digest}) can't become the pin. Nothing was written.`);
    text = text.replace(sha, blob.digest);
    console.log(`   sha256: ${sha} → ${blob.digest}`);
  }
  return text === before ? null : { path, text };
}

function refuseOldRevision(name) {
  const [lock, manifest] = ['Cargo.lock', 'package/package.json'].map((f) => {
    const path = `packages/${name}/${f}`;
    const base = existsSync(join(root, path)) ? spawnSync('git', ['show', `${resolveBase({ tip: true })}:${path}`], { encoding: 'utf8', cwd: root }) : null;
    return base?.status === 0 ? [base.stdout, readFileSync(join(root, path), 'utf8')] : null;
  });
  if (!lock || !manifest || lock[0] === lock[1]) return;
  const [was, now] = manifest.map((text) => JSON.parse(text).version);
  if (was === now) throw new Error(`${name}: Cargo.lock changed, but package.json still has ${now}, which ${baseRef} already has. Run refresh-source-meta.mjs ${name} for the next -N.`);
}

function refuseOldSource(name, version) {
  const recipe = recipeJson(name);
  if (!recipe.source?.url || recipe.source.tag) return;
  let base;
  try {
    base = baseRecipe(name, { tip: true });
  } catch {
    return;
  }
  const was = String(base?.version || '');
  if (!base?.source?.url || !was || was === version) return;
  let urls;
  try {
    urls = [expandUrl(base.source, was), expandUrl(recipe.source, version)];
  } catch {
    return;
  }
  if (urls[0] !== urls[1]) return;
  throw new Error(
    `${name}: version: moved from ${was} to ${version}, but source.url is still ${urls[1]}, so this would build ${was} and call it ${version}. ` +
      'Move source.url (with commit: and tree:) to the new release, or give the source a tag: that follows {{version}}. Nothing was written.'
  );
}

/** source.mirrors (or sources.<key>.mirrors), expanded like its url. */
function mirrorsOf(src, version, label) {
  const listed = src.mirrors === undefined || src.mirrors === null ? [] : src.mirrors;
  if (!Array.isArray(listed) || listed.some((m) => typeof m !== 'string' || !m)) {
    throw new Error(`${label}.mirrors must be a list of URL templates`);
  }
  const expanded = listed.map((m) => expandUrl(src, version, m));
  return String(src.url || '').startsWith(GNU_KERNEL) ? gnuMirrors(expandUrl(src, version), expanded) : expanded;
}

const GNU_KERNEL = 'https://mirrors.kernel.org/gnu/';

function gnuMirrors(url, listed) {
  const path = url.slice(GNU_KERNEL.length);
  const hosts = new Set(listed.map((m) => URL.parse(m)?.host));
  const derived = ['https://ftpmirror.gnu.org/gnu/', 'https://ftp.gnu.org/gnu/'].map((b) => b + path);
  return [...listed, ...derived.filter((m) => !hosts.has(new URL(m).host))];
}

/**
 * url failed: fetch the source from its mirrors. A mirror only stands in for
 * the url, it never sets or refreshes a pin: it is tried only when the pin
 * and the url are both the base's (so the pin came from the url), and its
 * bytes count only when they match that pin.
 */
function fetchFromMirrors({ name, job, label, src, url, version, mirrors, urlError }) {
  const who = `${name}${job.key ? '/' + job.key : ''}`;
  const pin = String(src.sha256 || '');
  const refuse = (why) =>
    new Error(
      `${name}: download failed for ${url} (${urlError}), and ${label}.mirrors can't stand in: ${why}. ` +
        'A mirror never sets or refreshes a pin; the pin comes from the url alone.'
    );
  if (!/^[0-9a-f]{64}$/i.test(pin)) throw refuse(`${label}.sha256 is ${pin ? `"${pin}"` : 'empty'}, so there is no pin to match`);
  let base;
  try {
    base = baseRecipe(name, { tip: true });
  } catch (e) {
    throw refuse(e instanceof Error ? e.message : String(e));
  }
  const baseJob = base && sourceJobs(base).find((j) => j.key === job.key);
  if (!baseJob) throw refuse(`${label} is new against ${baseRef}`);
  let baseUrl = null;
  try {
    baseUrl = expandUrl(baseJob.src, String(base.version || ''));
  } catch {
    baseUrl = null;
  }
  if (baseUrl !== url) throw refuse(`the url changed against ${baseRef} (${baseUrl || '(none)'} → ${url})`);
  const baseSha = String(baseJob.src.sha256 || '');
  if (baseSha !== pin) throw refuse(`this branch set the pin (${pin}; ${baseRef} pins ${baseSha || '(none)'})`);
  const tried = [];
  for (const m of mirrors) {
    let blob;
    try {
      blob = fetchBlob(m, pin);
    } catch (e) {
      tried.push(`${m}: download failed`);
      console.log(`   mirror ${m}: download failed`);
      continue;
    }
    if (blob.digest === pin) {
      console.log(`source: ${who} from mirror ${m} (sha256 match)`);
      return blob;
    }
    rmSync(blob.dir, { recursive: true, force: true });
    tried.push(`${m}: sha256 ${blob.digest} != pin ${pin} (${blob.details})`);
    console.log(`   mirror ${m}: sha256 ${blob.digest} does not match the pin ${pin} (${blob.details}); rejected`);
  }
  throw new Error(`${name}: download failed for ${url} (${urlError}), and no ${label}.mirrors entry matches the pin ${pin}: ${tried.join('; ')}`);
}

/**
 * Replace a specific sha256 value. Prefer exact old→new; for multi-source
 * recipes that share no unique old sha, match the nearest sha256 after a
 * url: line containing a distinctive fragment.
 */
function replaceSha(text, { oldSha, newSha, urlHint }) {
  if (oldSha && oldSha.length === 64 && text.includes(oldSha)) {
    return text.replace(oldSha, newSha);
  }
  // Find url line containing hint, then the next sha256
  const lines = text.split('\n');
  let hintIdx = -1;
  if (urlHint) {
    const frag = urlHint.replace(/\{\{[^}]+\}\}/g, '');
    const needle = frag.slice(0, 40);
    hintIdx = lines.findIndex((l) => l.includes('url:') && (l.includes(needle) || l.includes(urlHint)));
  }
  const start = hintIdx >= 0 ? hintIdx : 0;
  for (let i = start; i < Math.min(lines.length, start + 8); i++) {
    const m = lines[i].match(/^(\s*sha256:\s*")([0-9a-fA-F]{64})?("\s*)$/);
    if (m) {
      lines[i] = `${m[1]}${newSha}${m[3]}`;
      return lines.join('\n');
    }
  }
  // Fallback: first sha256 in file
  const re = /sha256:\s*"([0-9a-fA-F]{64})?"/;
  if (!re.test(text)) throw new Error('no sha256 field to replace');
  return text.replace(re, `sha256: "${newSha}"`);
}

const NPM_TARBALL = /^https:\/\/registry\.npmjs\.org\/((?:@[^/@]+\/)?[^/@]+)\/-\/([^/]+)\.tgz$/;
const SRI = /^(sha256|sha384|sha512)-[A-Za-z0-9+/]+={0,2}$/;

function npmTarball(url) {
  const m = NPM_TARBALL.exec(url);
  const short = m ? m[1].split('/').pop() : '';
  if (!m || !m[2].startsWith(`${short}-`)) return null;
  return { pkg: m[1], version: m[2].slice(short.length + 1) };
}

function sri(file, like) {
  const algo = SRI.test(like) ? like.split('-')[0] : 'sha512';
  return `${algo}-${createHash(algo).update(readFileSync(file)).digest('base64')}`;
}

function npmDistIntegrity(name, { pkg, version }) {
  const doc = `https://registry.npmjs.org/${pkg.replace('/', '%2f')}/${encodeURIComponent(version)}`;
  let meta;
  try {
    const body = execFileSync('curl', ['-fsSL', '--retry', CURL_RETRY, '--retry-all-errors', '--retry-delay', '2', doc], {
      encoding: 'utf8',
      maxBuffer: 1 << 26,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    meta = JSON.parse(body);
  } catch (e) {
    const why = String(e.stderr || e.message).trim().split('\n').pop();
    throw new Error(`${name}: can't read npm's version document ${doc} (${why}). Nothing was written.`);
  }
  if (meta?.name !== pkg || meta?.version !== version) {
    throw new Error(`${name}: ${doc} describes ${meta?.name}@${meta?.version}, not ${pkg}@${version}. Nothing was written.`);
  }
  const want = String(meta.dist?.integrity || '');
  if (!SRI.test(want)) {
    throw new Error(`${name}: npm's dist.integrity for ${pkg}@${version} is ${want ? `"${want}"` : 'missing'}, not one sha256, sha384 or sha512 hash. Nothing was written.`);
  }
  return want;
}

function replaceIntegrity(text, { label, oldValue, newValue, urlHint }) {
  if (oldValue && text.split(oldValue).length === 2) return text.replace(oldValue, () => newValue);
  const lines = text.split('\n');
  const indent = (l) => /^ */.exec(l)[0].length;
  const at = lines.findIndex((l) => /^\s*url:/.test(l) && l.includes(urlHint));
  for (let i = at + 1; at >= 0 && i < lines.length; i++) {
    const l = lines[i];
    if (l.trim() && !l.trim().startsWith('#') && indent(l) < indent(lines[at])) break;
    const m = /^(\s*integrity:\s*")([^"]*)("\s*)$/.exec(l);
    if (m && indent(l) === indent(lines[at])) {
      lines[i] = `${m[1]}${newValue}${m[3]}`;
      return lines.join('\n');
    }
  }
  throw new Error(`no ${label}.integrity line to replace`);
}

function pinIntegrity({ name, label, src, url, file, text, check, mismatches, why }) {
  if (src.integrity === undefined || src.integrity === null) return text;
  const npm = npmTarball(url);
  if (!npm) {
    console.log(`   ${label}.integrity left alone: ${url} is not an npm registry tarball`);
    return text;
  }
  const pinned = String(src.integrity);
  const have = sri(file, pinned);
  if (have === pinned) {
    console.log(`   integrity unchanged: ${pinned}`);
    return text;
  }
  const stale = `${label}.integrity ${pinned || '(empty)'} != downloaded ${have}`;
  if (mismatches) {
    mismatches.push(stale);
    return text;
  }
  if (check) throw new Error(`${name}: ${stale} for ${url}. ${why || `Refresh it with refresh-recipe-sha.mjs ${name}.`}`);
  const want = npmDistIntegrity(name, npm);
  const got = sri(file, want);
  if (got !== want) {
    throw new Error(`${name}: npm's dist.integrity for ${npm.pkg}@${npm.version} is ${want}, but ${url} hashes to ${got}. Nothing was written.`);
  }
  console.log(`   integrity: ${pinned || '(none)'} → ${want} (npm's dist.integrity, matches the download)`);
  return replaceIntegrity(text, { label, oldValue: pinned, newValue: want, urlHint: String(src.url) });
}

/** @returns {Map<string, { line: string, issue: number }>} package → its allowlist entry */
function readAllowlist(path) {
  const out = new Map();
  if (!existsSync(path)) return out;
  for (const [i, raw] of readFileSync(path, 'utf8').split('\n').entries()) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^(\S+)\s+#(\d+)\s+\S/);
    if (!m) throw new Error(`${path}:${i + 1}: want "<package> #<issue> <reason>", got "${line}"`);
    out.set(m[1], { line, issue: Number(m[2]) });
  }
  return out;
}

/** Run git for a tag re-pin (no user/system config, no prompts). */
const gitEnv = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0' };

/** { commit, tree } that tag names in repo (an annotated tag is peeled), or null when there is no such tag. */
function resolveTag(repo, tag) {
  const dir = mkdtempSync(join(tmpdir(), 'homescoop-tag-'));
  try {
    const git = (...a) => execFileSync('git', [`--git-dir=${dir}`, ...a], { encoding: 'utf8', env: gitEnv, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    git('init', '-q', '--bare');
    try {
      git('fetch', '-q', '--depth=1', '--no-tags', repo, `+refs/tags/${tag}:refs/tags/${tag}`);
    } catch (e) {
      const msg = String(e?.stderr || e?.message || e);
      if (/couldn't find remote ref|not our ref|no such ref/i.test(msg)) return null;
      throw new Error(`git fetch ${repo} refs/tags/${tag}: ${msg.trim().split('\n').pop()}`);
    }
    return {
      commit: git('rev-parse', `refs/tags/${tag}^{commit}`),
      tree: git('rev-parse', `refs/tags/${tag}^{tree}`),
      time: Number(git('show', '-s', '--format=%ct', `refs/tags/${tag}^{commit}`)),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * source.tag (sources.<key>.tag): the upstream tag a commit-pinned source
 * follows, a template like its url (`v{{version}}`). Renovate bumps only
 * `version:`, so the url, commit and tree still name the old release's commit
 * (wasi-yq #2061, #2088). When the tag names another commit, re-pin: the old
 * commit becomes the tag's in recipe.yaml (url, commit:) and tree: the
 * commit's tree; in package/README.md, whose version text
 * sync-package-version.mjs rewrites, its 7-hex short form too (written with
 * the recipe). about.notes is left alone, like its version text. The sha256
 * refresh that follows then sees a changed url and checks the archive against
 * the new tree.
 *
 * Only a commit carried over from the base is re-pinned, and only for a new
 * tag: the same tag naming another commit than the base pinned means it moved
 * upstream, which fails. With --check (or mismatches) it re-pins nothing.
 * Returns { text, src, swap } re-pinned, or null when the pin is already the tag's.
 */
function commitDate(like, seconds) {
  const iso = new Date(seconds * 1000).toISOString();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(like)) return iso.replace(/\.\d{3}Z$/, 'Z');
  if (/^\d{4}-\d{2}-\d{2}$/.test(like)) return iso.slice(0, 10);
  if (/^\d+$/.test(like)) return String(seconds);
  return null;
}

function replaceBuildDate(text, { name, was, now }) {
  const lines = text.split('\n');
  const start = lines.indexOf('build:');
  const end = lines.findIndex((l, i) => i > start && /^\S/.test(l));
  const at = start < 0 ? -1 : lines.findIndex((l, i) => i > start && (end < 0 || i < end) && /^ {2}date: "[^"]*"\s*$/.test(l));
  if (at < 0 || lines[at].trim() !== `date: "${was}"`) throw new Error(`${name}: no build.date line "${was}" in recipe.yaml to rewrite. Nothing was written.`);
  lines[at] = lines[at].replace(`"${was}"`, `"${now}"`);
  return lines.join('\n');
}

function npmCommit(name, source, version) {
  const url = expandUrl(source, version);
  const blob = fetchSource(url, String(source.sha256 || ''));
  try {
    const said = String(JSON.parse(execFileSync('tar', ['-xzOf', blob.file, 'package/package.json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })).version);
    const [, release, short] = /^(.+)\+g([0-9a-f]{7,40})$/.exec(said) ?? [];
    if (release !== version) throw new Error(`${name}: ${url} calls itself ${said}, not ${version}+g<commit>, so it names no commit to pin. Nothing was written.`);
    return { said, short };
  } finally {
    rmSync(blob.dir, { recursive: true, force: true });
  }
}

function resolveShort(repo, short) {
  const dir = mkdtempSync(join(tmpdir(), 'homescoop-commit-'));
  try {
    const git = (...a) => execFileSync('git', [`--git-dir=${dir}`, ...a], { encoding: 'utf8', env: gitEnv, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    git('init', '-q', '--bare');
    git('fetch', '-q', '--filter=tree:0', '--no-tags', repo, '+refs/heads/*:refs/heads/*');
    const [commit, tree, time] = git('show', '-s', '--format=%H %T %ct', `${short}^{commit}`).split(' ');
    return { commit, tree, time: Number(time) };
  } catch (e) {
    throw new Error(`${repo} has no single commit ${short} on a branch: ${String(e?.stderr || e?.message || e).trim().split('\n').pop()}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function repinTag({ name, job, label, src, version, text, check, mismatches, build, source }) {
  const npm = src.commit_from === 'npm';
  if (src.commit_from !== undefined && (!npm || src.tag || !job.key)) throw new Error(`${label}.commit_from must be "npm", on an entry of sources: without a tag:`);
  if (!src.tag && !npm) return null;
  const named = npm ? npmCommit(name, source, version) : null;
  const tag = npm ? named.said : expandUrl(src, version, src.tag);
  const from = npm ? 'commit_from' : 'tag';
  const gh = githubArchive(expandUrl(src, version));
  const repo = String(src.git || gh?.repo || '');
  const pinned = String(src.commit || gh?.commit || '');
  if (!repo || !/^[0-9a-f]{40}$/.test(pinned)) {
    throw new Error(`${label}.${from} needs a GitHub archive URL of a commit, or ${label}.git and ${label}.commit`);
  }
  if (!String(src.url).includes(pinned)) throw new Error(`${label}.${from} needs ${label}.url to name the pinned commit ${pinned}`);
  const got = !npm ? resolveTag(repo, tag) : pinned.startsWith(named.short) ? { commit: pinned } : resolveShort(repo, named.short);
  if (!got) throw new Error(`${label}.tag ${tag} is not a tag of ${repo}`);
  if (got.commit === pinned) {
    console.log(`   ${from} ${tag}: ${pinned} (pinned)`);
    return null;
  }
  const moved = `${label}.${from} ${tag} of ${repo} names ${got.commit}, the recipe pins ${pinned}`;
  if (mismatches) {
    mismatches.push(moved);
    return null;
  }
  if (check) throw new Error(`${moved}. Re-pin it with refresh-recipe-sha.mjs ${name}.`);
  const base = baseRecipe(name, { tip: true });
  const baseJob = base && sourceJobs(base).find((j) => j.key === job.key);
  let baseCommit = '';
  let baseTag = '';
  if (baseJob) {
    try {
      const baseVersion = String(base.version || '');
      baseCommit = String(baseJob.src.commit || githubArchive(expandUrl(baseJob.src, baseVersion))?.commit || '');
      baseTag = npm ? (baseVersion === version ? tag : '') : expandUrl(baseJob.src, baseVersion, baseJob.src.tag || src.tag);
    } catch {
      /* a base url or tag that doesn't expand: treated as no base pin */
    }
  }
  if (baseCommit !== pinned) {
    throw new Error(
      `${moved}, and this branch set that commit (${baseRef} pins ${baseCommit || '(none)'}). ` +
        'Only a commit carried over from the base is re-pinned. Nothing was written.'
    );
  }
  if (baseTag === tag) {
    throw new Error(
      `${moved}, but ${baseRef} pins ${pinned} for the same ${npm ? 'version' : 'tag'}, so the ${npm ? 'npm release' : 'tag'} moved upstream. ` +
        'Nothing was written; find out why before changing the pin.'
    );
  }
  const short = (c) => c.slice(0, 7);
  const full = (t) => t.split(pinned).join(got.commit);
  const swap = (t) => full(t).replace(new RegExp(`\\b${short(pinned)}\\b`, 'g'), short(got.commit));
  let out = full(text);
  const next = { ...src, url: String(src.url).split(pinned).join(got.commit), commit: src.commit ? got.commit : src.commit };
  if (src.tree) {
    const oldTree = String(src.tree);
    if (!out.includes(oldTree)) throw new Error(`${label}.tree ${oldTree} is not in recipe.yaml`);
    out = out.split(oldTree).join(got.tree);
    next.tree = got.tree;
  }
  if (!job.key && build?.date !== undefined && build?.date !== null) {
    const was = String(build.date);
    const now = commitDate(was, got.time);
    if (now === null) {
      throw new Error(
        `${name}: build.date "${was}" is not an ISO 8601 UTC time, a date or Unix seconds, so the re-pin can't write ${got.commit}'s committer date in its format. Nothing was written.`
      );
    }
    if (now !== was) out = replaceBuildDate(out, { name, was, now });
    console.log(`   build.date: ${was} → ${now} (the committer date of ${got.commit})`);
  }
  console.log(`   ${from} ${tag}: re-pin ${pinned} → ${got.commit}${src.tree ? ` (tree ${src.tree} → ${got.tree})` : ''}`);
  console.log(`recipe-sha: REPIN ${name}${job.key ? `/${job.key}` : ''} ${tag} ${pinned}→${got.commit}`);
  return { text: out, src: next, swap, manifest: npm ? full : null };
}

function refreshOne(name, { check = checkOnly, why = '', mismatches = null } = {}) {
  const recipe = recipeJson(name);
  const path = join(root, 'packages', name, 'recipe.yaml');
  let text = readFileSync(path, 'utf8');
  const version = String(recipe.version || '');
  const swaps = [];
  const manifests = [];
  if (!check) refuseOldSource(name, version);

  for (const job of sourceJobs(recipe)) {
    let src = job.src;
    const label = job.key ? `sources.${job.key}` : 'source';
    let url;
    try {
      url = expandUrl(src, version);
    } catch (e) {
      console.log(`skip ${name}${job.key ? '/' + job.key : ''}: ${e.message}`);
      continue;
    }
    if (!url || url === 'null') {
      console.log(`skip ${name}${job.key ? '/' + job.key : ''}: no url`);
      continue;
    }
    if (String(src.sha256 || '') === 'skip') {
      console.log(`skip ${name}${job.key ? '/' + job.key : ''}: sha256 skip (prebuilt, not fetched)`);
      continue;
    }
    const repinned = repinTag({ name, job, label, src, version, text, check, mismatches, build: recipe.build, source: recipe.source });
    if (repinned) {
      text = repinned.text;
      src = repinned.src;
      url = expandUrl(src, version);
      swaps.push(repinned.swap);
      if (repinned.manifest) manifests.push(repinned.manifest);
    }
    console.log(`== ${name}${job.key ? ' sources.' + job.key : ''}: ${url}`);
    const mirrors = mirrorsOf(src, version, label);
    let blob;
    try {
      blob = fetchSource(url, String(src.sha256 || ''));
      if (mirrors.length && blob.usable) console.log(`source: ${name}${job.key ? '/' + job.key : ''} from url ${url}`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (!mirrors.length) {
        throw new Error(
          `${name}: download failed for ${url} (${msg}). ` +
            'Make source.url derive from {{version}} / {{major}}.{{minor}}.'
        );
      }
      blob = fetchFromMirrors({ name, job, label, src, url, version, mirrors, urlError: msg.split('\n')[0] });
    }
    if (mirrors.length && !blob.usable) {
      try {
        const mirrored = fetchFromMirrors({ name, job, label, src, url, version, mirrors, urlError: blob.details });
        rmSync(blob.dir, { recursive: true, force: true });
        blob = mirrored;
      } catch (e) {
        console.log(`   ${e instanceof Error ? e.message : e}`);
      }
    }
    try {
      const digest = blob.digest;
      const oldSha = String(src.sha256 || '');
      const pinTree = src.tree ? String(src.tree) : '';
      const treeOk = (narrow = false) => {
        const gh = githubArchive(url);
        const repo = String(src.git || gh?.repo || '');
        const commit = String(src.commit || gh?.commit || '');
        if (!repo || !commit) throw new Error(`${label}.tree needs a GitHub archive URL of a commit, or ${label}.git and ${label}.commit`);
        const listed = Array.isArray(src.tree_subst) ? src.tree_subst.map(String) : [];
        const r = checkArchiveTree({ archive: blob.file, repo, commit, tree: pinTree, ...(narrow ? { allowSubst: listed } : {}) });
        console.log(`   ${describeTree(r, pinTree)}`);
        return r;
      };
      if (oldSha === digest) {
        console.log(`   sha256 unchanged: ${digest}`);
        if (pinTree && verifyTree) {
          const r = treeOk();
          if (!r.ok) throw new Error(`${url} does not match the pinned ${label}.tree ${pinTree}: ${r.problems[0]}`);
        }
        text = pinIntegrity({ name, label, src, url, file: blob.file, text, check, mismatches, why });
        continue;
      }
      if (mismatches) {
        mismatches.push(`${label}: ${oldSha || '(empty)'} != ${digest}`);
        continue;
      }
      if (check) {
        throw new Error(
          `${name}: recipe sha256 ${oldSha || '(empty)'} != downloaded ${digest} for ${url} (${blob.details}). ` +
            (why ||
              'Renovate does not update checksums; wait for the recipe-sha job or run refresh-recipe-sha.mjs.')
        );
      }
      const base = baseRecipe(name, { tip: true });
      const baseJob = base && sourceJobs(base).find((j) => j.key === job.key);
      let baseUrl = null;
      if (baseJob) {
        try {
          baseUrl = expandUrl(baseJob.src, String(base.version || ''));
        } catch {
          baseUrl = null;
        }
      }
      if (baseUrl === url) {
        const unchanged = `${url} changed bytes for an unchanged URL (pinned ${oldSha || '(empty)'}, got ${digest}): ${blob.details}`;
        if (!pinTree) {
          throw new Error(
            `${unchanged}. The URL is the same as at ${baseRef}, so ` +
              (blob.usable ? 'the upstream bytes moved under the pin. ' : 'the server sent something other than the source, twice. ') +
              'Nothing was written; find out why before changing the pin.'
          );
        }
        const basePin = baseJob ? String(baseJob.src.sha256 || '') : '';
        if (ciReroll && oldSha !== basePin) {
          throw new Error(`${unchanged}, and the pin differs from ${baseRef}'s (${basePin || '(none)'}); --ci-reroll accepts a re-roll only of a pin carried over unchanged. Nothing was written.`);
        }
        if (!blob.usable) throw new Error(`${unchanged}. The server sent something other than the source, twice. Nothing was written.`);
        const r = treeOk(ciReroll);
        if (!r.ok) {
          throw new Error(`${unchanged}, and it does not match the pinned ${label}.tree ${pinTree}${ciReroll ? ` under --ci-reroll (source.tree_subst ${JSON.stringify(src.tree_subst || [])})` : ''} (${r.problems[0]}). Nothing was written.`);
        }
        if (!reroll) {
          throw new Error(
            `${unchanged}. Its tree matches ${label}.tree ${pinTree}, so this looks like a re-roll of a generated archive. ` +
              'Nothing was written; refresh it explicitly with --reroll.'
          );
        }
        console.log(`   re-roll: the archive matches ${label}.tree ${pinTree}; sha256 ${oldSha} → ${digest} for the same URL`);
        const shown = Object.entries(r.values || {}).map(([p, v]) => ` subst=${p}${JSON.stringify(v)}`).join('');
        console.log(`recipe-sha: REROLL ${name}${job.key ? `/${job.key}` : ''} ${oldSha}→${digest} sha256 tree=${pinTree}${shown}${keepPin ? ' (pin kept)' : ''}`);
        if (keepPin) continue;
      } else {
        const baseSha = baseJob ? String(baseJob.src.sha256 || '') : '';
        if (oldSha && oldSha !== baseSha) {
          throw new Error(
            `${url} changed bytes under a pin this branch already set (pinned ${oldSha}, got ${digest}; ${baseRef} pins ${baseSha || '(none)'}): ${blob.details}. ` +
              'Only a pin carried over from the base, or an empty one, is refreshed. Nothing was written.'
          );
        }
        if (!blob.usable) {
          throw new Error(`${url} is not the source: ${blob.details}. Its sha256 (${digest}) can't become the pin. Nothing was written.`);
        }
        console.log(`   url changed against ${baseRef}: ${baseUrl || '(new)'} → ${url}`);
        if (pinTree) {
          const r = treeOk();
          if (!r.ok) {
            throw new Error(`${url} does not match the pinned ${label}.tree ${pinTree} (${r.problems[0]}); update ${label}.tree with the URL. Nothing was written.`);
          }
        }
      }
      text = replaceSha(text, {
        oldSha,
        newSha: digest,
        urlHint: String(src.url || ''),
      });
      console.log(`   sha256: ${oldSha || '(none)'} → ${digest}`);
      text = pinIntegrity({ name, label, src, url, file: blob.file, text, check, mismatches, why });
    } finally {
      rmSync(blob.dir, { recursive: true, force: true });
    }
  }

  if (mismatches) return;
  const build = refreshBuild(name, check || verifyTree);
  if (check) return;
  text = refreshGo(name, recipe, text);
  text = refreshZig(name, recipe, text);
  writeFileSync(path, text);
  if (build) writeFileSync(build.path, build.text);
  // A re-pin also names the new commit in package/README.md (repinTag).
  const readme = join(root, 'packages', name, 'package', 'README.md');
  if (swaps.length && existsSync(readme)) {
    const was = readFileSync(readme, 'utf8');
    const now = swaps.reduce((t, swap) => swap(t), was);
    if (now !== was) writeFileSync(readme, now);
  }
  const manifest = join(root, 'packages', name, 'package', 'package.json');
  if (manifests.length && existsSync(manifest)) {
    writeFileSync(manifest, manifests.reduce((t, swap) => swap(t), readFileSync(manifest, 'utf8')));
  }
}

const allowlist = readAllowlist(join(root, 'scripts/recipe-sha-allowlist.txt'));
const fixtures = process.env.RECIPE_SHA_FIXTURES ? JSON.parse(readFileSync(process.env.RECIPE_SHA_FIXTURES, 'utf8')) : null;

/** OPEN / CLOSED for a homescoop issue. */
async function issueState(n) {
  if (fixtures) return String(fixtures.issues?.[n] ?? 'OPEN').toUpperCase();
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  const res = await fetch(`https://api.github.com/repos/ai-ecoverse/homescoop/issues/${n}`, {
    headers: { accept: 'application/vnd.github+json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
  });
  if (!res.ok) throw new Error(`GitHub issue #${n}: HTTP ${res.status}`);
  return String((await res.json()).state).toUpperCase();
}

/** true / false from scripts/cert-review/repack-input.mjs; null when the trace couldn't run. */
function chainAttested(name) {
  if (fixtures) return fixtures.attested?.[name] ?? false;
  const r = spawnSync(process.execPath, [join(root, 'scripts/cert-review/repack-input.mjs'), '--package', name], {
    encoding: 'utf8',
    cwd: root,
  });
  if (r.status === 2 || r.status === null) return null;
  try {
    return JSON.parse(r.stdout).attested === true;
  } catch {
    return null;
  }
}

/** Errors for an allowlist entry that has outlived its fix. */
async function staleEntry(name, entry, mismatches) {
  const out = [];
  if (!mismatches.length) out.push('its pins now match');
  if ((await issueState(entry.issue)) !== 'OPEN') out.push(`#${entry.issue} is closed`);
  const attested = chainAttested(name);
  if (attested === true) out.push('its repack chain is now attested (scripts/cert-review/repack-input.mjs)');
  if (attested === null) console.log(`::warning::${name}: repack-input.mjs could not trace the chain; attestation not checked`);
  return out;
}

for (const name of names) {
  try {
    const builder = spawnSync(
      process.execPath,
      [join(root, 'scripts/read-recipe.mjs'), name, '--field', 'builder'],
      { encoding: 'utf8', cwd: root }
    ).stdout.trim();
    if (builder === 'retired') {
      console.log(`skip ${name}: retired`);
      continue;
    }
    const recipe = recipeJson(name);
    if (recipe.repack?.from) {
      // Packaging-only repack of a published tarball: nothing fetches the
      // source, so recipe-sha verifies it and never rewrites it (#730).
      const go = String(recipe.toolchain?.go ?? '');
      const goWas = go && !verifyRepack ? String(baseRecipe(name, { tip: true })?.toolchain?.go ?? go) : go;
      if (go !== goWas) throw new Error(`${name}: toolchain.go moved from ${goWas} to ${go}, but repack: reuses the bytes of ${recipe.repack.from}, built with ${goWas}. Drop repack: so it rebuilds. Nothing was written.`);
      if (!verifyRepack) {
        console.log(`skip ${name}: repack of ${recipe.repack.from} (pins verified with --verify-repack)`);
        continue;
      }
      const entry = allowlist.get(name);
      if (entry) {
        const mismatches = [];
        refreshOne(name, { check: true, mismatches });
        const stale = await staleEntry(name, entry, mismatches);
        if (stale.length) {
          throw new Error(
            `${name}: scripts/recipe-sha-allowlist.txt entry "${entry.line}" is stale: ${stale.join('; ')}. ` +
              'Drop the entry (and fix any pin that still mismatches).'
          );
        }
        console.log(`known ${name}: repack of ${recipe.repack.from}, allowlisted (${entry.line}): ${mismatches.join('; ')}`);
        continue;
      }
      console.log(`verify ${name}: repack of ${recipe.repack.from}`);
      refreshOne(name, {
        check: true,
        why:
          'This recipe is a repack, so no build fetches its source and nothing else checks the pin. ' +
          'Record the source the repacked bytes were really built from (or drop repack: and rebuild).',
      });
      continue;
    }
    if (allowlist.has(name)) {
      console.log(`::warning::${name} is in scripts/recipe-sha-allowlist.txt but is not a repack; drop the entry`);
    }
    if (verifyTree) refuseOldRevision(name);
    if (!recipe.source?.url || recipe.source.url === null) {
      console.log(`skip ${name}: null source`);
      continue;
    }
    refreshOne(name);
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    console.log(`recipe-sha: FAIL ${name}: ${(e instanceof Error ? e.message : String(e)).split('\n')[0]}`);
    process.exit(1);
  }
}
console.log(`recipe-sha: PASS ${names.length} recipe${names.length === 1 ? '' : 's'}${checkOnly ? ' checked' : ''}${verifyRepack ? ', repacks verified' : ''}`);
