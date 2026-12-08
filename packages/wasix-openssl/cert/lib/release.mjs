import { readFileSync } from 'node:fs';

const RECIPE = new URL('../../recipe.yaml', import.meta.url);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const RELEASE_DATE = /^([1-9]|[12]\d|3[01]) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{4})$/;

export function recipeVersion(text = readFileSync(RECIPE, 'utf8')) {
  const m = /^version: "(\d+\.\d+\.\d+)"$/m.exec(text);
  if (!m) throw new Error('wasix-openssl: recipe.yaml names no X.Y.Z version');
  return m[1];
}

export function releaseEpoch(date) {
  const m = RELEASE_DATE.exec(date ?? '');
  const t = m ? Date.UTC(Number(m[3]), MONTHS.indexOf(m[2]), Number(m[1])) : NaN;
  if (!m || new Date(t).getUTCDate() !== Number(m[1])) {
    throw new Error(`wasix-openssl: ${JSON.stringify(date)} is not an OpenSSL release date (D Mon YYYY)`);
  }
  return t / 1000;
}

export function builtOnLine(epoch) {
  const d = new Date(epoch * 1000);
  const two = (n) => String(n).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, ' ');
  return `built on: ${DAYS[d.getUTCDay()]} ${MONTHS[d.getUTCMonth()]} ${day} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())} ${d.getUTCFullYear()} UTC`;
}

export function checkVersion(assert, stdout, label, want = recipeVersion()) {
  const m = /^OpenSSL (\S+) (\S+ \S+ \S+)\n(built on: [^\n]*)$/m.exec(stdout);
  assert.ok(m, `${label}: no OpenSSL_version line followed by OPENSSL_BUILT_ON\n${stdout}`);
  if (!m) return;
  assert.equal(m[1], want, `${label}: OpenSSL_version names ${m[1]}, recipe.yaml's version is ${want}`);
  assert.match(m[2], RELEASE_DATE, `${label}: OpenSSL_version's release date`);
  if (!RELEASE_DATE.test(m[2])) return;
  assert.equal(m[3], builtOnLine(releaseEpoch(m[2])), `${label}: OPENSSL_BUILT_ON is not SOURCE_DATE_EPOCH, the release date ${m[2]} (VERSION.dat)`);
}
